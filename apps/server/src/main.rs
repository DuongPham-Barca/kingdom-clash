use std::{collections::HashMap, env, net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderValue, Method, StatusCode},
    routing::{get, post},
};
use event_gateway::{EventInput, EventKind, MemoryDeduper};
use game_core::{GameState, Rules, Team};
use serde::Serialize;
use socketioxide::{SocketIo, extract::SocketRef};
use tokio::sync::Mutex;
use tower_http::cors::CorsLayer;

#[derive(Clone)]
struct AppState {
    runtime: Arc<Mutex<Runtime>>,
    io: SocketIo,
}

struct Runtime {
    match_state: GameState,
    rules: Rules,
    teams: HashMap<String, Team>,
    deduper: MemoryDeduper,
    paused: bool,
    finished_ticks: u32,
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
        }
    }

    fn advance(&mut self) {
        if self.paused {
            return;
        }
        if self.match_state.is_finished() {
            self.finished_ticks += 1;
            if self.finished_ticks >= 50 {
                let next_round = self.match_state.round + 1;
                self.match_state = GameState::new(next_round, &self.rules);
                self.teams.clear();
                self.finished_ticks = 0;
            }
        } else {
            self.match_state.step(&self.rules);
        }
    }

    fn accept_event(&mut self, input: EventInput) -> EventResponse {
        if !self.deduper.accept("mock", &input.event_id) {
            return EventResponse::ignored("duplicate_event");
        }
        if self.match_state.is_finished() {
            return EventResponse::ignored("match_finished");
        }
        match input.kind {
            EventKind::Comment => {
                let team = input
                    .comment
                    .as_deref()
                    .and_then(gift_engine::selected_team);
                if let Some(team) = team {
                    self.teams.insert(input.user_id, team);
                    EventResponse::accepted("team_selected")
                } else {
                    EventResponse::ignored("comment_not_command")
                }
            }
            EventKind::Gift => {
                let Some(team) = self.teams.get(&input.user_id).copied() else {
                    return EventResponse::ignored("team_required");
                };
                let commands = gift_engine::commands_for_gift(
                    input.gift_id.as_deref().unwrap_or(""),
                    input.count,
                    team,
                );
                if commands.is_empty() {
                    return EventResponse::ignored("unknown_gift");
                }
                self.match_state.apply(&self.rules, &commands);
                EventResponse::accepted("gift_applied")
            }
        }
    }
}

#[derive(Serialize)]
struct EventResponse {
    status: &'static str,
    reason: &'static str,
}

impl EventResponse {
    fn accepted(reason: &'static str) -> Self {
        Self {
            status: "accepted",
            reason,
        }
    }
    fn ignored(reason: &'static str) -> Self {
        Self {
            status: "ignored",
            reason,
        }
    }
}

#[derive(Serialize)]
struct Snapshot {
    version: u8,
    paused: bool,
    match_state: GameState,
}

async fn current(State(state): State<AppState>) -> Json<Snapshot> {
    let runtime = state.runtime.lock().await;
    Json(Snapshot {
        version: 1,
        paused: runtime.paused,
        match_state: runtime.match_state.clone(),
    })
}

async fn dev_event(
    State(state): State<AppState>,
    Json(input): Json<EventInput>,
) -> (StatusCode, Json<EventResponse>) {
    if let Err(reason) = input.validate() {
        return (
            StatusCode::BAD_REQUEST,
            Json(EventResponse::ignored(reason)),
        );
    }
    let mut runtime = state.runtime.lock().await;
    (StatusCode::OK, Json(runtime.accept_event(input)))
}

async fn pause(State(state): State<AppState>) -> StatusCode {
    state.runtime.lock().await.paused = true;
    StatusCode::NO_CONTENT
}

async fn resume(State(state): State<AppState>) -> StatusCode {
    state.runtime.lock().await.paused = false;
    StatusCode::NO_CONTENT
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let bind = env::var("KC_BIND").unwrap_or_else(|_| "127.0.0.1:3000".into());
    let address: SocketAddr = bind.parse()?;
    let dev_mode = env::var("KC_DEV_MODE").is_ok_and(|v| v == "true");
    let origin = env::var("KC_CORS_ORIGIN").unwrap_or_else(|_| "http://localhost:5173".into());
    let origin: HeaderValue = origin.parse()?;

    let (socket_layer, io) = SocketIo::new_layer();
    let state = AppState {
        runtime: Arc::new(Mutex::new(Runtime::new())),
        io: io.clone(),
    };
    let connect_state = state.clone();
    io.ns("/", move |socket: SocketRef| {
        let state = connect_state.clone();
        async move {
            let runtime = state.runtime.lock().await;
            let snapshot = Snapshot {
                version: 1,
                paused: runtime.paused,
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
                runtime.advance();
                Snapshot {
                    version: 1,
                    paused: runtime.paused,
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
        .route("/api/matches/current", get(current));
    if dev_mode {
        app = app
            .route("/api/dev/events", post(dev_event))
            .route("/api/dev/pause", post(pause))
            .route("/api/dev/resume", post(resume));
    }
    let app = app.with_state(state).layer(cors).layer(socket_layer);
    let listener = tokio::net::TcpListener::bind(address).await?;
    println!("kingdom-server listening on http://{address} (dev_mode={dev_mode})");
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(
        id: &str,
        user: &str,
        kind: EventKind,
        text: Option<&str>,
        gift: Option<&str>,
    ) -> EventInput {
        EventInput {
            event_id: id.into(),
            user_id: user.into(),
            kind,
            comment: text.map(str::to_owned),
            gift_id: gift.map(str::to_owned),
            count: 1,
        }
    }

    #[test]
    fn duplicate_gift_does_not_spawn_twice() {
        let mut runtime = Runtime::new();
        runtime.accept_event(input("a", "viewer", EventKind::Comment, Some("#red"), None));
        let gift = input("b", "viewer", EventKind::Gift, None, Some("demo_soldier"));
        assert_eq!(runtime.accept_event(gift.clone()).status, "accepted");
        assert_eq!(runtime.accept_event(gift).reason, "duplicate_event");
        assert_eq!(runtime.match_state.units.len(), 1);
    }

    #[test]
    fn gift_requires_team() {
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
                .reason,
            "team_required"
        );
    }
}
