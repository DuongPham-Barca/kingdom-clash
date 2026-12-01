use std::time::{Duration, Instant};

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use game_core::{Lane, Team};
use serde::{Deserialize, Serialize};

use crate::{AppState, authorized};

const DURATION: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum CueKind {
    Rally,
    MarkLane,
    Charge,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CueRequest {
    round: u64,
    team: Team,
    lane: Lane,
    kind: CueKind,
}

pub(crate) struct BattleCue {
    id: u64,
    request: CueRequest,
    ends_at: Instant,
}

#[derive(Serialize)]
pub(crate) struct BattleCueSnapshot {
    id: u64,
    team: Team,
    lane: Lane,
    kind: CueKind,
    remaining_ms: u64,
}

impl BattleCue {
    pub(crate) fn snapshot(&self) -> Option<BattleCueSnapshot> {
        let remaining = self.ends_at.saturating_duration_since(Instant::now());
        (remaining.as_millis() > 0).then_some(BattleCueSnapshot {
            id: self.id,
            team: self.request.team,
            lane: self.request.lane,
            kind: self.request.kind,
            remaining_ms: remaining.as_millis() as u64,
        })
    }
}

pub(crate) async fn show_cue(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<CueRequest>, JsonRejection>,
) -> StatusCode {
    if !authorized(&headers, &state.admin_token) {
        return StatusCode::UNAUTHORIZED;
    }
    let Ok(Json(request)) = body else {
        return StatusCode::BAD_REQUEST;
    };
    let mut runtime = state.runtime.lock().await;
    if request.round != runtime.match_state.round || runtime.match_state.is_finished() {
        return StatusCode::CONFLICT;
    }
    runtime.cue_sequence += 1;
    runtime.battle_cue = Some(BattleCue {
        id: runtime.cue_sequence,
        request,
        ends_at: Instant::now() + DURATION,
    });
    StatusCode::NO_CONTENT
}
