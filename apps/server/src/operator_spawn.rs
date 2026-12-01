use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use game_core::{Command, Lane, Team, UnitKind};
use serde::{Deserialize, Serialize};

use crate::{AppState, Runtime, authorized};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SpawnRequest {
    pub request_id: String,
    pub round: u64,
    pub team: Team,
    pub lane: Lane,
    pub kind: UnitKind,
    pub count: u8,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct SpawnReceipt {
    pub request: SpawnRequest,
    pub tick: u64,
    pub spawned: u8,
}

impl SpawnRequest {
    fn valid(&self) -> bool {
        self.round > 0
            && (1..=128).contains(&self.request_id.len())
            && self
                .request_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
            && (1..=20).contains(&self.count)
            && matches!(
                self.kind,
                UnitKind::Soldier | UnitKind::Archer | UnitKind::Tank | UnitKind::Hero
            )
    }
}

type SpawnError = (StatusCode, Json<SpawnProblem>);

#[derive(Serialize)]
pub(crate) struct SpawnProblem {
    error: &'static str,
}

fn problem(status: StatusCode, error: &'static str) -> SpawnError {
    (status, Json(SpawnProblem { error }))
}

fn replay(receipt: SpawnReceipt, request: &SpawnRequest) -> Result<SpawnReceipt, SpawnError> {
    if &receipt.request == request {
        Ok(receipt)
    } else {
        Err(problem(StatusCode::CONFLICT, "request_id_conflict"))
    }
}

impl Runtime {
    async fn spawn_as_operator(
        &mut self,
        request: SpawnRequest,
    ) -> Result<SpawnReceipt, SpawnError> {
        if let Some(previous) = self.operator_spawns.get(&request.request_id) {
            return replay(previous.clone(), &request);
        }
        if request.round != self.match_state.round {
            return Err(problem(StatusCode::CONFLICT, "round_changed"));
        }
        if self.match_state.is_finished() {
            return Err(problem(StatusCode::CONFLICT, "match_finished"));
        }
        let alive = self
            .match_state
            .units
            .iter()
            .filter(|unit| unit.team == request.team)
            .count();
        let free = self.rules.max_units_per_team.saturating_sub(alive);
        let spawned = usize::from(request.count).min(free) as u8;
        let command = Command::Spawn {
            team: request.team,
            lane: request.lane,
            kind: request.kind,
            count: spawned,
        };
        let receipt = SpawnReceipt {
            request,
            tick: self.match_state.tick,
            spawned,
        };
        if let (Some(db), Some(id)) = (&self.database, self.match_id) {
            let previous = db
                .record_operator_spawn(id, &receipt, &command)
                .await
                .map_err(|error| {
                    eprintln!("operator spawn error: {error:#}");
                    problem(StatusCode::SERVICE_UNAVAILABLE, "database_unavailable")
                })?;
            if let Some(previous) = previous {
                return replay(previous, &receipt.request);
            }
        } else {
            self.operator_spawns
                .insert(receipt.request.request_id.clone(), receipt.clone());
        }
        self.match_state.apply(&self.rules, &[command]);
        Ok(receipt)
    }
}

pub(crate) async fn spawn_units(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<SpawnRequest>, JsonRejection>,
) -> Result<Json<SpawnReceipt>, SpawnError> {
    if !authorized(&headers, &state.admin_token) {
        return Err(problem(StatusCode::UNAUTHORIZED, "unauthorized"));
    }
    let Json(request) = body.map_err(|_| problem(StatusCode::BAD_REQUEST, "invalid_spawn"))?;
    if !request.valid() {
        return Err(problem(StatusCode::BAD_REQUEST, "invalid_spawn"));
    }
    let mut runtime = state.runtime.lock().await;
    runtime.spawn_as_operator(request).await.map(Json)
}
