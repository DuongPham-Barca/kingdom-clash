use std::{collections::HashMap, env, net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    routing::{get, post},
};
use event_gateway::{EVENT_VERSION, EventInput, EventKind, MemoryDeduper};
use game_core::{
    Command, FlankDirection, GameState, GiantBlock, Lane, Rules, Team, UnitKind, VoteError,
};
use gift_engine::GiftMapping;
use serde::{Deserialize, Serialize};
use socketioxide::{SocketIo, extract::SocketRef};
use tokio::sync::Mutex;
use tower_http::cors::CorsLayer;

mod battle_cue;
mod operator_spawn;
mod persistence;
mod series;
use battle_cue::{BattleCue, BattleCueSnapshot};
use operator_spawn::SpawnReceipt;
use persistence::{Database, History, apply_actions};
use series::{BreakTimer, RoundTracker, Series, SeriesKey, SeriesView};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "snake_case")]
enum Action {
    SelectTeam {
        user_id: String,
        team: Team,
    },
    VoteLane {
        user_id: String,
        lane: Lane,
    },
    VoteFlank {
        user_id: String,
        direction: FlankDirection,
    },
    Game(Command),
}

#[derive(Clone)]
struct AppState {
    runtime: Arc<Mutex<Runtime>>,
    io: SocketIo,
    admin_token: Option<String>,
}

struct Runtime {
    match_state: GameState,
    rules: Rules,
    next_rules: Rules,
    teams: HashMap<String, Team>,
    tracker: RoundTracker,
    series: Option<Series>,
    deduper: MemoryDeduper,
    paused: bool,
    finished_ticks: u32,
    operator_spawns: HashMap<String, SpawnReceipt>,
    battle_cue: Option<BattleCue>,
    cue_sequence: u64,
    database: Option<Database>,
    match_id: Option<i64>,
}

impl Runtime {
    fn new(rules: Rules) -> Self {
        Self {
            match_state: GameState::new(1, &rules),
            next_rules: rules.clone(),
            series: rules.has_series().then(|| Series::new(SeriesKey::first(1))),
            rules,
            teams: HashMap::new(),
            tracker: RoundTracker::default(),
            deduper: MemoryDeduper::default(),
            paused: false,
            finished_ticks: 0,
            operator_spawns: HashMap::new(),
            battle_cue: None,
            cue_sequence: 0,
            database: None,
            match_id: None,
        }
    }

    fn install_round(
        &mut self,
        match_id: Option<i64>,
        round: u64,
        rules: Rules,
        key: Option<SeriesKey>,
    ) {
        if let Some((series, key)) = self.series.as_mut().zip(key)
            && series.key.id == key.id
        {
            self.tracker.reset_round();
            series.key = key;
            series.current = None;
        } else {
            self.teams.clear();
            self.tracker = RoundTracker::default();
            self.series = key.map(Series::new);
        }
        self.match_state = GameState::new(round, &rules);
        self.rules = rules;
        self.match_id = match_id;
        self.finished_ticks = 0;
        self.operator_spawns.clear();
        self.battle_cue = None;
        self.paused = false;
    }

    fn step_match(&mut self) {
        self.tracker
            .step(&mut self.match_state, &self.teams, &self.rules);
    }

    fn apply_actions(&mut self, actor: Option<&str>, actions: Vec<Action>) -> anyhow::Result<()> {
        apply_actions(
            &mut self.match_state,
            &mut self.teams,
            &mut self.tracker,
            &self.rules,
            actor,
            actions,
        )
    }

    async fn finish_series_round(&mut self) -> anyhow::Result<()> {
        let (Some(series), Some(outcome)) = (&mut self.series, self.match_state.outcome) else {
            return Ok(());
        };
        if series.current.is_some() {
            return Ok(());
        }
        let recap = self.tracker.recap(series.key.slot, outcome, &self.rules);
        let mut timer = BreakTimer::new(series.would_finish(outcome));
        if self.paused {
            timer = timer.set_paused(true);
        }
        if let (Some(db), Some(id)) = (&self.database, self.match_id) {
            timer = db
                .finish_series_round(id, &self.match_state, &recap, timer)
                .await?;
        }
        series.record(series.key.slot, &recap);
        series.current = Some((recap, timer));
        Ok(())
    }

    async fn advance(&mut self) -> anyhow::Result<()> {
        if self.paused {
            return Ok(());
        }
        if self.match_state.is_finished() {
            self.finish_series_round().await?;
            let continuing = if let Some(series) = &self.series {
                let (recap, timer) = series
                    .current
                    .as_ref()
                    .expect("finished series round has a recap");
                if timer.remaining_ms() > 0 {
                    return Ok(());
                }
                series
                    .champion()
                    .is_none()
                    .then(|| series.key.after(recap.outcome))
            } else {
                self.finished_ticks += 1;
                if self.finished_ticks < 50 {
                    return Ok(());
                }
                None
            };
            let rules = if continuing.is_some() {
                self.rules.clone()
            } else {
                self.next_rules.clone()
            };
            let (match_id, round, key) = if let Some(db) = &self.database {
                let (id, round, key) = db.create_round(&rules, continuing, self.match_id).await?;
                (Some(id), round, key)
            } else {
                let next_series_id = self.series.as_ref().map_or(1, |series| series.key.id + 1);
                let key = continuing
                    .or_else(|| rules.has_series().then(|| SeriesKey::first(next_series_id)));
                (None, self.match_state.round + 1, key)
            };
            self.install_round(match_id, round, rules, key);
            return Ok(());
        }

        self.step_match();
        if self.series.is_some() && self.match_state.is_finished() {
            self.finish_series_round().await?;
        } else if let (Some(db), Some(id)) = (&self.database, self.match_id)
            && (self.match_state.tick.is_multiple_of(10) || self.match_state.is_finished())
        {
            db.update_progress(id, &self.match_state).await?;
        }
        Ok(())
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            version: 1,
            paused: self.paused,
            rules: self.rules.clone(),
            match_state: self.match_state.clone(),
            series: self.series.as_ref().map(Series::view),
            battle_cue: self
                .battle_cue
                .as_ref()
                .filter(|_| !self.match_state.is_finished())
                .and_then(BattleCue::snapshot),
        }
    }

    fn plan_event(&self, input: &EventInput) -> (EventResponse, Vec<Action>) {
        if self.match_state.is_finished() {
            return (EventResponse::ignored("match_finished"), vec![]);
        }
        match &input.kind {
            EventKind::Comment => {
                self.plan_comment(&input.user_id, input.comment.as_deref().unwrap_or_default())
            }
            EventKind::Gift => {
                let Some(team) = self.teams.get(&input.user_id).copied() else {
                    return (EventResponse::ignored("team_required"), vec![]);
                };
                let mapping = gift_engine::commands_for_mock_gift(
                    input.gift_id.as_deref().unwrap_or(""),
                    input.count,
                    team,
                    self.rules.version,
                );
                let commands = match mapping {
                    GiftMapping::Commands(commands) => commands,
                    GiftMapping::Giant(kind) => return self.plan_giant(team, kind),
                    GiftMapping::UnknownGift => {
                        return (EventResponse::ignored("unknown_gift"), vec![]);
                    }
                    GiftMapping::InvalidCount => {
                        return (EventResponse::ignored("invalid_gift_count"), vec![]);
                    }
                };
                if commands.is_empty() {
                    return (EventResponse::ignored("unknown_gift"), vec![]);
                }
                (
                    EventResponse::accepted("gift_applied"),
                    commands.into_iter().map(Action::Game).collect(),
                )
            }
        }
    }

    fn plan_giant(&self, team: Team, kind: UnitKind) -> (EventResponse, Vec<Action>) {
        if self.paused {
            return (EventResponse::ignored("giant_paused"), vec![]);
        }
        let reason = match self.match_state.check_giant_slot(team, &self.rules) {
            Ok(()) => {
                return (
                    EventResponse::accepted("gift_applied"),
                    vec![Action::Game(Command::SummonGiant { team, kind })],
                );
            }
            Err(GiantBlock::TeamCap) => "giant_team_cap",
            Err(GiantBlock::UnitCap) => "unit_cap_reached",
        };
        (EventResponse::ignored(reason), vec![])
    }

    fn plan_comment(&self, user_id: &str, comment: &str) -> (EventResponse, Vec<Action>) {
        if let Some(team) = gift_engine::selected_team(comment) {
            if let Some(&existing) = self.teams.get(user_id) {
                let reason = if existing == team {
                    "already_on_team"
                } else {
                    "team_locked"
                };
                return (EventResponse::ignored(reason), vec![]);
            }
            return (
                EventResponse::accepted("team_selected"),
                vec![Action::SelectTeam {
                    user_id: user_id.into(),
                    team,
                }],
            );
        }

        let comment = comment.to_lowercase();
        if self.rules.phase_5f.is_some() {
            let mut words = comment.split_whitespace();
            let direction = match (words.next(), words.next(), words.next()) {
                (Some("đổi"), Some("cầu"), None) | (Some("doi"), Some("cau"), None) => {
                    Some(FlankDirection::Top)
                }
                (Some("đổi"), Some("sông"), None) | (Some("doi"), Some("song"), None) => {
                    Some(FlankDirection::Bottom)
                }
                _ => None,
            };
            if let Some(direction) = direction {
                return self.plan_flank_vote(user_id, direction);
            }
        }
        if self.rules.phase_5a.is_none() {
            return (EventResponse::ignored("comment_not_command"), vec![]);
        }
        let lane = match comment.trim() {
            "cầu" | "cau" => Lane::Top,
            "giữa" | "giua" => Lane::Middle,
            "sông" | "song" => Lane::Bottom,
            _ => return (EventResponse::ignored("comment_not_command"), vec![]),
        };
        if !self.teams.contains_key(user_id) {
            return (EventResponse::ignored("team_required"), vec![]);
        }
        if self.paused {
            return (EventResponse::ignored("vote_paused"), vec![]);
        }
        match self.match_state.check_vote(user_id, lane) {
            Ok(()) => (
                EventResponse::accepted("vote_recorded"),
                vec![Action::VoteLane {
                    user_id: user_id.into(),
                    lane,
                }],
            ),
            Err(VoteError::Closed) => (EventResponse::ignored("vote_closed"), vec![]),
            Err(VoteError::Unchanged) => (EventResponse::ignored("vote_unchanged"), vec![]),
        }
    }

    fn plan_flank_vote(
        &self,
        user_id: &str,
        direction: FlankDirection,
    ) -> (EventResponse, Vec<Action>) {
        if !self.teams.contains_key(user_id) {
            return (EventResponse::ignored("team_required"), vec![]);
        }
        if self.paused {
            return (EventResponse::ignored("flank_vote_paused"), vec![]);
        }
        match self.match_state.check_flank_vote(user_id, direction) {
            Ok(()) => (
                EventResponse::accepted("flank_vote_recorded"),
                vec![Action::VoteFlank {
                    user_id: user_id.into(),
                    direction,
                }],
            ),
            Err(VoteError::Closed) => (EventResponse::ignored("flank_vote_closed"), vec![]),
            Err(VoteError::Unchanged) => (EventResponse::ignored("flank_vote_unchanged"), vec![]),
        }
    }

    async fn accept_event(&mut self, input: EventInput) -> anyhow::Result<EventResponse> {
        let (response, actions) = self.plan_event(&input);
        if let (Some(db), Some(id)) = (&self.database, self.match_id) {
            if !db
                .record_event(
                    id,
                    self.match_state.tick,
                    &input,
                    response.status,
                    response.reason,
                    &actions,
                )
                .await?
            {
                return Ok(EventResponse::ignored("duplicate_event"));
            }
        } else if !self.deduper.accept("mock", &input.event_id) {
            return Ok(EventResponse::ignored("duplicate_event"));
        }
        self.apply_actions(Some(&input.user_id), actions)?;
        Ok(response)
    }
}

#[derive(Serialize)]
struct EventResponse {
    version: u8,
    status: &'static str,
    reason: &'static str,
}

impl EventResponse {
    fn accepted(reason: &'static str) -> Self {
        Self {
            version: EVENT_VERSION,
            status: "accepted",
            reason,
        }
    }
    fn ignored(reason: &'static str) -> Self {
        Self {
            version: EVENT_VERSION,
            status: "ignored",
            reason,
        }
    }
}

#[derive(Serialize)]
struct Snapshot {
    version: u8,
    paused: bool,
    rules: Rules,
    match_state: GameState,
    #[serde(skip_serializing_if = "Option::is_none")]
    series: Option<SeriesView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    battle_cue: Option<BattleCueSnapshot>,
}

#[derive(Serialize)]
struct GiftNotice {
    version: u8,
    round: u64,
    team: Team,
    gift_id: String,
    count: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    giant_kind: Option<UnitKind>,
}

async fn current(State(state): State<AppState>) -> Json<Snapshot> {
    let runtime = state.runtime.lock().await;
    Json(runtime.snapshot())
}

async fn dev_event(
    State(state): State<AppState>,
    payload: Result<Json<EventInput>, JsonRejection>,
) -> (StatusCode, Json<EventResponse>) {
    let Json(input) = match payload {
        Ok(input) => input,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(EventResponse::ignored("invalid_json")),
            );
        }
    };
    if let Err(reason) = input.validate() {
        return (
            StatusCode::BAD_REQUEST,
            Json(EventResponse::ignored(reason)),
        );
    }
    let mut runtime = state.runtime.lock().await;
    let notice = input.gift_id.as_ref().and_then(|gift_id| {
        runtime.teams.get(&input.user_id).map(|&team| GiftNotice {
            version: 1,
            round: runtime.match_state.round,
            team,
            gift_id: gift_id.clone(),
            count: input.count,
            giant_kind: gift_engine::giant_kind_for_mock_gift(gift_id, runtime.rules.version),
        })
    });
    match runtime.accept_event(input).await {
        Ok(response) => {
            drop(runtime);
            if response.reason == "gift_applied"
                && let Some(notice) = notice
            {
                let _ = state.io.emit("match.gift.v1", &notice).await;
            }
            (StatusCode::OK, Json(response))
        }
        Err(error) => {
            eprintln!("database event error: {error:#}");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(EventResponse::ignored("database_unavailable")),
            )
        }
    }
}

async fn ready(State(state): State<AppState>) -> StatusCode {
    let database = { state.runtime.lock().await.database.clone() };
    match database {
        Some(db) if db.ready().await => StatusCode::OK,
        Some(_) => StatusCode::SERVICE_UNAVAILABLE,
        None => StatusCode::OK,
    }
}

fn authorized(headers: &HeaderMap, token: &Option<String>) -> bool {
    let (Some(expected), Some(value)) = (token, headers.get(header::AUTHORIZATION)) else {
        return false;
    };
    let Some(actual) = value.to_str().ok().and_then(|v| v.strip_prefix("Bearer ")) else {
        return false;
    };
    use subtle::ConstantTimeEq;
    actual.as_bytes().ct_eq(expected.as_bytes()).into()
}

#[derive(Serialize)]
struct SourceStatus {
    kind: &'static str,
    status: &'static str,
}

#[derive(Serialize)]
struct Overview {
    snapshot: Snapshot,
    source: SourceStatus,
    persistence: &'static str,
}

async fn overview(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Overview>, StatusCode> {
    if !authorized(&headers, &state.admin_token) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let runtime = state.runtime.lock().await;
    Ok(Json(Overview {
        snapshot: runtime.snapshot(),
        source: SourceStatus {
            kind: "mock",
            status: "simulator",
        },
        persistence: if runtime.database.is_some() {
            "postgres"
        } else {
            "memory"
        },
    }))
}

async fn history(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<History>, StatusCode> {
    if !authorized(&headers, &state.admin_token) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let db = { state.runtime.lock().await.database.clone() };
    let Some(db) = db else {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    };
    db.history().await.map(Json).map_err(|error| {
        eprintln!("history error: {error:#}");
        StatusCode::SERVICE_UNAVAILABLE
    })
}

async fn set_paused(state: AppState, headers: HeaderMap, paused: bool) -> StatusCode {
    if !authorized(&headers, &state.admin_token) {
        return StatusCode::UNAUTHORIZED;
    }
    let mut runtime = state.runtime.lock().await;
    if runtime.paused == paused {
        return StatusCode::NO_CONTENT;
    }
    if let Err(error) = runtime.finish_series_round().await {
        eprintln!("recap recovery error: {error:#}");
        return StatusCode::SERVICE_UNAVAILABLE;
    }
    let timer = runtime
        .series
        .as_ref()
        .and_then(|series| series.current.as_ref())
        .map(|(_, timer)| timer.set_paused(paused));
    if let (Some(db), Some(id)) = (&runtime.database, runtime.match_id)
        && let Err(error) = db.set_paused(id, &runtime.match_state, paused, timer).await
    {
        eprintln!("operator action error: {error:#}");
        return StatusCode::SERVICE_UNAVAILABLE;
    }
    runtime.paused = paused;
    if let Some((_, current_timer)) = runtime
        .series
        .as_mut()
        .and_then(|series| series.current.as_mut())
        && let Some(timer) = timer
    {
        *current_timer = timer;
    }
    StatusCode::NO_CONTENT
}

async fn pause(State(state): State<AppState>, headers: HeaderMap) -> StatusCode {
    set_paused(state, headers, true).await
}

async fn resume(State(state): State<AppState>, headers: HeaderMap) -> StatusCode {
    set_paused(state, headers, false).await
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let bind = env::var("KC_BIND").unwrap_or_else(|_| "127.0.0.1:3000".into());
    let address: SocketAddr = bind.parse()?;
    let dev_mode = env::var("KC_DEV_MODE").is_ok_and(|v| v == "true");
    let admin_token = env::var("KC_ADMIN_TOKEN").ok().filter(|v| !v.is_empty());
    if admin_token.as_ref().is_some_and(|v| v.len() < 32) {
        anyhow::bail!("KC_ADMIN_TOKEN must contain at least 32 characters");
    }
    let origin = env::var("KC_CORS_ORIGIN").unwrap_or_else(|_| "http://localhost:5173".into());
    let origin: HeaderValue = origin.parse()?;

    let mut default_rules = Rules::default();
    if dev_mode && let Ok(value) = env::var("KC_DEV_MATCH_TICKS") {
        let ticks: u64 = value.parse()?;
        if ticks == 0 {
            anyhow::bail!("KC_DEV_MATCH_TICKS must be positive");
        }
        default_rules.max_ticks = ticks;
    }
    default_rules.validate().map_err(anyhow::Error::msg)?;
    let runtime = if let Ok(url) = env::var("KC_DATABASE_URL") {
        let db = Database::connect(&url).await?;
        db.load_or_create(default_rules).await?
    } else if dev_mode {
        eprintln!("KC_DATABASE_URL missing: dev-only RAM mode; progress will not survive restart");
        Runtime::new(default_rules)
    } else {
        anyhow::bail!("KC_DATABASE_URL is required when KC_DEV_MODE is false");
    };
    let (socket_layer, io) = SocketIo::new_layer();
    let state = AppState {
        runtime: Arc::new(Mutex::new(runtime)),
        io: io.clone(),
        admin_token,
    };
    let connect_state = state.clone();
    io.ns("/", move |socket: SocketRef| {
        let state = connect_state.clone();
        async move {
            let runtime = state.runtime.lock().await;
            let snapshot = runtime.snapshot();
            let _ = socket.emit("match.snapshot.v1", &snapshot);
        }
    });

    let tick_state = state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(100));
        let mut send_counter = 0u8;
        loop {
            interval.tick().await;
            let snapshot = {
                let mut runtime = tick_state.runtime.lock().await;
                if let Err(error) = runtime.advance().await {
                    eprintln!("database tick error: {error:#}");
                    runtime.paused = true;
                }
                runtime.snapshot()
            };
            send_counter = (send_counter + 1) % 2;
            if send_counter == 0 {
                let _ = tick_state.io.emit("match.snapshot.v1", &snapshot).await;
            }
        }
    });

    let cors = CorsLayer::new()
        .allow_origin(origin)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([axum::http::header::CONTENT_TYPE]);
    let mut app = Router::new()
        .route("/health/live", get(|| async { "ok" }))
        .route("/health/ready", get(ready))
        .route("/api/matches/current", get(current))
        .route("/api/admin/overview", get(overview))
        .route("/api/admin/history", get(history))
        .route("/api/admin/pause", post(pause))
        .route("/api/admin/resume", post(resume))
        .route("/api/admin/spawn", post(operator_spawn::spawn_units))
        .route("/api/admin/cue", post(battle_cue::show_cue));
    if dev_mode {
        app = app.route("/api/dev/events", post(dev_event));
    }
    let app = app.with_state(state).layer(cors).layer(socket_layer);
    let listener = tokio::net::TcpListener::bind(address).await?;
    let bound_address = listener.local_addr()?;
    println!("kingdom-server listening on http://{bound_address} (dev_mode={dev_mode})");
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admin_token_is_required_and_exact() {
        let token = Some("a".repeat(32));
        let mut headers = HeaderMap::new();
        assert!(!authorized(&headers, &token));
        headers.insert(header::AUTHORIZATION, "Bearer wrong".parse().unwrap());
        assert!(!authorized(&headers, &token));
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", "a".repeat(32)).parse().unwrap(),
        );
        assert!(authorized(&headers, &token));
        assert!(!authorized(&headers, &None));
    }

    fn input(
        id: &str,
        user: &str,
        kind: EventKind,
        text: Option<&str>,
        gift: Option<&str>,
    ) -> EventInput {
        EventInput {
            version: EVENT_VERSION,
            event_id: id.into(),
            user_id: user.into(),
            kind,
            comment: text.map(str::to_owned),
            gift_id: gift.map(str::to_owned),
            count: 1,
        }
    }

    #[tokio::test]
    async fn legacy_round_keeps_its_rules_until_the_next_round() {
        let new_rules = Rules::default();
        let mut runtime = Runtime::new(new_rules.clone());
        runtime.rules = serde_json::from_value(serde_json::json!({
            "base_hp": 1000,
            "max_ticks": 1,
            "wave_every_ticks": 80,
            "max_units_per_team": 150
        }))
        .unwrap();
        runtime.rules.validate().unwrap();
        runtime.match_state = GameState::new(1, &runtime.rules);
        runtime.series = None;

        assert_eq!(runtime.rules.version, 1);
        assert!(runtime.match_state.reinforcements.is_none());
        assert_eq!(
            runtime.plan_comment("viewer", "cầu").0.reason,
            "comment_not_command"
        );
        runtime.advance().await.unwrap();
        assert!(runtime.match_state.is_finished());
        for _ in 0..50 {
            runtime.advance().await.unwrap();
        }
        assert_eq!(runtime.match_state.round, 2);
        assert_eq!(runtime.rules, new_rules);
        assert!(runtime.match_state.reinforcements.is_some());
    }

    #[tokio::test]
    async fn new_objectives_wait_for_the_next_series() {
        for saved_version in [4, 5, 6] {
            let next_rules = Rules::default();
            let mut saved_rules = next_rules.clone();
            saved_rules.version = saved_version;
            saved_rules.phase_5f = None;
            if saved_version < 6 {
                saved_rules.phase_5e = None;
            }
            if saved_version == 4 {
                saved_rules.phase_5d = None;
            }
            saved_rules.validate().unwrap();

            let mut runtime = Runtime::new(next_rules);
            runtime.install_round(None, 1, saved_rules, Some(SeriesKey::first(1)));
            for expected_version in [saved_version, 7] {
                runtime.match_state.blue_base_hp = 0;
                runtime.advance().await.unwrap();
                let (_, timer) = runtime.series.as_mut().unwrap().current.as_mut().unwrap();
                *timer = BreakTimer::Deadline(0);
                runtime.advance().await.unwrap();
                assert_eq!(runtime.rules.version, expected_version);
                assert_eq!(
                    runtime.match_state.supply_cart.is_some(),
                    expected_version >= 5
                );
                assert_eq!(
                    runtime.match_state.stone_bridge.is_some(),
                    expected_version >= 6
                );
                assert_eq!(
                    runtime.match_state.flank_switch.is_some(),
                    expected_version == 7
                );
            }
        }
    }

    #[tokio::test]
    async fn stored_v2_round_keeps_ordinary_galaxy_and_lion_mappings() {
        let mut saved_rules = serde_json::to_value(Rules::default()).unwrap();
        saved_rules["version"] = 2.into();
        saved_rules.as_object_mut().unwrap().remove("phase_5b");
        saved_rules.as_object_mut().unwrap().remove("phase_5d");
        saved_rules.as_object_mut().unwrap().remove("phase_5e");
        saved_rules.as_object_mut().unwrap().remove("phase_5f");
        let rules: Rules = serde_json::from_value(saved_rules).unwrap();
        rules.validate().unwrap();
        let mut runtime = Runtime::new(rules);
        runtime
            .accept_event(input(
                "choose",
                "viewer",
                EventKind::Comment,
                Some("đỏ"),
                None,
            ))
            .await
            .unwrap();
        let mut galaxy = input("galaxy", "viewer", EventKind::Gift, None, Some("11046"));
        galaxy.count = 2;
        assert_eq!(
            runtime.accept_event(galaxy).await.unwrap().reason,
            "gift_applied"
        );
        let lion = input("lion", "viewer", EventKind::Gift, None, Some("6369"));
        assert_eq!(
            runtime.accept_event(lion).await.unwrap().reason,
            "gift_applied"
        );
        assert_eq!(
            runtime
                .match_state
                .units
                .iter()
                .map(|unit| unit.kind)
                .collect::<Vec<_>>(),
            [UnitKind::Tank, UnitKind::Tank, UnitKind::Hero]
        );
        assert!(
            runtime
                .match_state
                .units
                .iter()
                .all(|unit| unit.giant.is_none())
        );
    }

    #[tokio::test]
    async fn duplicate_gift_does_not_spawn_twice() {
        let mut runtime = Runtime::new(Rules::default());
        runtime
            .accept_event(input("a", "viewer", EventKind::Comment, Some("#red"), None))
            .await
            .unwrap();
        let gift = input("b", "viewer", EventKind::Gift, None, Some("demo_soldier"));
        assert_eq!(
            runtime.accept_event(gift.clone()).await.unwrap().status,
            "accepted"
        );
        assert_eq!(
            runtime.accept_event(gift).await.unwrap().reason,
            "duplicate_event"
        );
        assert_eq!(runtime.match_state.units.len(), 1);
    }

    #[tokio::test]
    async fn gift_requires_team() {
        let mut runtime = Runtime::new(Rules::default());
        assert_eq!(
            runtime
                .accept_event(input(
                    "a",
                    "viewer",
                    EventKind::Gift,
                    None,
                    Some("demo_soldier")
                ))
                .await
                .unwrap()
                .reason,
            "team_required"
        );
    }

    #[tokio::test]
    async fn team_is_locked_for_one_round() {
        let mut runtime = Runtime::new(Rules::default());
        let red = input("first", "viewer", EventKind::Comment, Some("#red"), None);
        let blue = input("second", "viewer", EventKind::Comment, Some("#blue"), None);
        assert_eq!(
            runtime.accept_event(red).await.unwrap().reason,
            "team_selected"
        );
        assert_eq!(
            runtime.accept_event(blue).await.unwrap().reason,
            "team_locked"
        );
        assert_eq!(runtime.teams.get("viewer"), Some(&Team::Red));
    }

    #[tokio::test]
    async fn hero_combo_has_explicit_rejection_reason() {
        let mut runtime = Runtime::new(Rules::default());
        runtime
            .accept_event(input(
                "team",
                "viewer",
                EventKind::Comment,
                Some("#red"),
                None,
            ))
            .await
            .unwrap();
        let mut gift = input("combo", "viewer", EventKind::Gift, None, Some("demo_hero"));
        gift.count = 2;
        assert_eq!(
            runtime.accept_event(gift).await.unwrap().reason,
            "invalid_gift_count"
        );
        assert!(runtime.match_state.units.is_empty());
    }
}
