use std::{collections::HashMap, env, net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    routing::{get, post},
};
use event_gateway::{EVENT_VERSION, EventInput, EventKind, MemoryDeduper};
use game_core::{GameState, Rules, Team};
use gift_engine::GiftMapping;
use serde::{Deserialize, Serialize};
use socketioxide::{SocketIo, extract::SocketRef};
use tokio::sync::Mutex;
use tower_http::cors::CorsLayer;

mod persistence;
use persistence::{Database, History, apply_action};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "snake_case")]
enum Action {
    SelectTeam { user_id: String, team: Team },
    Game(game_core::Command),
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
    teams: HashMap<String, Team>,
    deduper: MemoryDeduper,
    paused: bool,
    finished_ticks: u32,
    database: Option<Database>,
    match_id: Option<i64>,
}

impl Runtime {
    fn new() -> Self {
        let rules = Rules::default();
        Self {
            match_state: GameState::new(1, &rules),
            rules,
            teams: HashMap::new(),
            deduper: MemoryDeduper::default(),
            paused: false,
            finished_ticks: 0,
            database: None,
            match_id: None,
        }
    }

    fn with_database(
        database: Database,
        match_id: i64,
        rules: Rules,
        match_state: GameState,
        teams: HashMap<String, Team>,
        paused: bool,
    ) -> Self {
        let mut runtime = Self::new();
        runtime.database = Some(database);
        runtime.match_id = Some(match_id);
        runtime.rules = rules;
        runtime.match_state = match_state;
        runtime.teams = teams;
        runtime.paused = paused;
        runtime
    }

    async fn advance(&mut self) -> anyhow::Result<()> {
        if self.paused {
            return Ok(());
        }
        if self.match_state.is_finished() {
            self.finished_ticks += 1;
            if self.finished_ticks >= 50 {
                let (match_id, next_round) = if let Some(db) = &self.database {
                    let (id, round) = db.create_next_match(&self.rules).await?;
                    (Some(id), round)
                } else {
                    (None, self.match_state.round + 1)
                };
                self.match_state = GameState::new(next_round, &self.rules);
                self.match_id = match_id;
                self.teams.clear();
                self.finished_ticks = 0;
            }
        } else {
            self.match_state.step(&self.rules);
            if let (Some(db), Some(id)) = (&self.database, self.match_id)
                && (self.match_state.tick.is_multiple_of(10) || self.match_state.is_finished())
            {
                db.update_progress(id, &self.match_state).await?;
            }
        }
        Ok(())
    }

    fn plan_event(&self, input: &EventInput) -> (EventResponse, Vec<Action>) {
        if self.match_state.is_finished() {
            return (EventResponse::ignored("match_finished"), vec![]);
        }
        match &input.kind {
            EventKind::Comment => {
                let team = input
                    .comment
                    .as_deref()
                    .and_then(gift_engine::selected_team);
                if let Some(team) = team {
                    if let Some(existing) = self.teams.get(&input.user_id) {
                        return if *existing == team {
                            (EventResponse::ignored("already_on_team"), vec![])
                        } else {
                            (EventResponse::ignored("team_locked"), vec![])
                        };
                    }
                    (
                        EventResponse::accepted("team_selected"),
                        vec![Action::SelectTeam {
                            user_id: input.user_id.clone(),
                            team,
                        }],
                    )
                } else {
                    (EventResponse::ignored("comment_not_command"), vec![])
                }
            }
            EventKind::Gift => {
                let Some(team) = self.teams.get(&input.user_id).copied() else {
                    return (EventResponse::ignored("team_required"), vec![]);
                };
                let mapping = gift_engine::commands_for_mock_gift(
                    input.gift_id.as_deref().unwrap_or(""),
                    input.count,
                    team,
                );
                let commands = match mapping {
                    GiftMapping::Commands(commands) => commands,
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
        for action in actions {
            apply_action(&mut self.match_state, &mut self.teams, &self.rules, action);
        }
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
}

#[derive(Serialize)]
struct GiftNotice {
    version: u8,
    round: u64,
    team: Team,
    gift_id: String,
    count: u8,
}

async fn current(State(state): State<AppState>) -> Json<Snapshot> {
    let runtime = state.runtime.lock().await;
    Json(Snapshot {
        version: 1,
        paused: runtime.paused,
        rules: runtime.rules.clone(),
        match_state: runtime.match_state.clone(),
    })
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
        snapshot: Snapshot {
            version: 1,
            paused: runtime.paused,
            rules: runtime.rules.clone(),
            match_state: runtime.match_state.clone(),
        },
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
    if let (Some(db), Some(id)) = (&runtime.database, runtime.match_id)
        && let Err(error) = db.set_paused(id, runtime.match_state.tick, paused).await
    {
        eprintln!("operator action error: {error:#}");
        return StatusCode::SERVICE_UNAVAILABLE;
    }
    runtime.paused = paused;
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
        let (id, rules, match_state, teams, paused) = db.load_or_create(&default_rules).await?;
        Runtime::with_database(db, id, rules, match_state, teams, paused)
    } else if dev_mode {
        eprintln!("KC_DATABASE_URL missing: dev-only RAM mode; progress will not survive restart");
        let mut runtime = Runtime::new();
        runtime.rules = default_rules.clone();
        runtime.match_state = GameState::new(1, &default_rules);
        runtime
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
            let snapshot = Snapshot {
                version: 1,
                paused: runtime.paused,
                rules: runtime.rules.clone(),
                match_state: runtime.match_state.clone(),
            };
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
                Snapshot {
                    version: 1,
                    paused: runtime.paused,
                    rules: runtime.rules.clone(),
                    match_state: runtime.match_state.clone(),
                }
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
        .route("/api/admin/resume", post(resume));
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
    async fn duplicate_gift_does_not_spawn_twice() {
        let mut runtime = Runtime::new();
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
        let mut runtime = Runtime::new();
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
        let mut runtime = Runtime::new();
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
        let mut runtime = Runtime::new();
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
