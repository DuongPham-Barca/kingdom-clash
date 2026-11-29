use std::collections::HashMap;

use anyhow::{Context, Result, bail};
use event_gateway::{EventInput, EventKind};
use game_core::{GameState, Outcome, Rules, Team};
use serde::Serialize;
use sqlx::{PgPool, Row, postgres::PgPoolOptions};

use crate::Action;

#[derive(Clone)]
pub struct Database {
    pool: PgPool,
}

#[derive(Serialize)]
pub struct History {
    matches: Vec<MatchHistory>,
    events: Vec<EventHistory>,
    operator_actions: Vec<OperatorAction>,
}

#[derive(Serialize)]
struct MatchHistory {
    round: i64,
    status: String,
    tick: i64,
    red_base_hp: i32,
    blue_base_hp: i32,
    winner: Option<String>,
    started_at: String,
    ended_at: Option<String>,
}

#[derive(Serialize)]
struct EventHistory {
    id: i64,
    round: i64,
    actor_key: String,
    kind: String,
    status: String,
    reason: String,
    tick: i64,
    received_at: String,
}

#[derive(Serialize)]
struct OperatorAction {
    round: i64,
    action: String,
    tick: i64,
    created_at: String,
}

impl Database {
    pub async fn connect(url: &str) -> Result<Self> {
        let pool = PgPoolOptions::new().max_connections(5).connect(url).await?;
        sqlx::migrate!("../../db/migrations").run(&pool).await?;
        Ok(Self { pool })
    }

    pub async fn ready(&self) -> bool {
        sqlx::query("SELECT 1").execute(&self.pool).await.is_ok()
    }

    pub async fn load_or_create(
        &self,
        default_rules: &Rules,
    ) -> Result<(i64, Rules, GameState, HashMap<String, Team>, bool)> {
        let active = sqlx::query("SELECT id, round_no, tick_no, rules_json, paused FROM matches WHERE status = 'active' ORDER BY id DESC LIMIT 1")
            .fetch_optional(&self.pool).await?;
        let Some(row) = active else {
            let (id, round) = self.create_next_match(default_rules).await?;
            return Ok((
                id,
                default_rules.clone(),
                GameState::new(round, default_rules),
                HashMap::new(),
                false,
            ));
        };
        let id: i64 = row.get("id");
        let round = u64::try_from(row.get::<i64, _>("round_no"))?;
        let saved_tick = u64::try_from(row.get::<i64, _>("tick_no"))?;
        let paused: bool = row.get("paused");
        let rules: Rules = serde_json::from_value(row.get("rules_json"))?;
        rules.validate().map_err(anyhow::Error::msg)?;
        let mut state = GameState::new(round, &rules);
        let mut teams = HashMap::new();
        let rows = sqlx::query("SELECT tick_no, payload_json FROM match_commands WHERE match_id = $1 ORDER BY tick_no, id")
            .bind(id).fetch_all(&self.pool).await?;
        for row in rows {
            let command_tick = u64::try_from(row.get::<i64, _>("tick_no"))?;
            while state.tick < command_tick {
                if state.is_finished() {
                    bail!("command after finished match");
                }
                state.step(&rules);
            }
            let action: Action = serde_json::from_value(row.get("payload_json"))?;
            apply_action(&mut state, &mut teams, &rules, action)?;
        }
        while state.tick < saved_tick {
            if state.is_finished() {
                bail!("saved tick after finished match");
            }
            state.step(&rules);
        }
        // Accepted commands committed just before a crash may be ahead of saved_tick.
        self.update_progress(id, &state).await?;
        Ok((id, rules, state, teams, paused))
    }

    pub async fn create_next_match(&self, rules: &Rules) -> Result<(i64, u64)> {
        rules.validate().map_err(anyhow::Error::msg)?;
        let row = sqlx::query("INSERT INTO matches (round_no, status, rules_json) VALUES ((SELECT COALESCE(MAX(round_no), 0) + 1 FROM matches), 'active', $1) RETURNING id, round_no")
            .bind(serde_json::to_value(rules)?)
            .fetch_one(&self.pool).await?;
        Ok((row.get("id"), u64::try_from(row.get::<i64, _>("round_no"))?))
    }

    /// Transaction commits the event and all resulting actions before RAM changes.
    /// false means this source event key has already been handled, possibly in an older round.
    pub async fn record_event(
        &self,
        match_id: i64,
        tick: u64,
        input: &EventInput,
        status: &str,
        reason: &str,
        actions: &[Action],
    ) -> Result<bool> {
        let mut tx = self.pool.begin().await?;
        let kind = match input.kind {
            EventKind::Comment => "comment",
            EventKind::Gift => "gift",
        };
        let row = sqlx::query("INSERT INTO ingested_events (match_id, source, source_event_key, actor_key, kind, payload_json, status, reason, tick_no) VALUES ($1, 'mock', $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (source, source_event_key) DO NOTHING RETURNING id")
            .bind(match_id).bind(&input.event_id).bind(&input.user_id).bind(kind)
            .bind(serde_json::to_value(input)?).bind(status).bind(reason).bind(i64::try_from(tick)?)
            .fetch_optional(&mut *tx).await?;
        let Some(row) = row else {
            return Ok(false);
        };
        let event_id: i64 = row.get("id");
        for (index, action) in actions.iter().enumerate() {
            sqlx::query("INSERT INTO match_commands (match_id, source_event_id, tick_no, action_no, payload_json) VALUES ($1, $2, $3, $4, $5)")
                .bind(match_id).bind(event_id).bind(i64::try_from(tick)?).bind(i32::try_from(index)?)
                .bind(serde_json::to_value(action)?).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(true)
    }

    pub async fn update_progress(&self, match_id: i64, state: &GameState) -> Result<()> {
        let winner = state.outcome.map(|outcome| match outcome {
            Outcome::Red => "red",
            Outcome::Blue => "blue",
            Outcome::Draw => "draw",
        });
        sqlx::query("UPDATE matches SET tick_no = $2, red_base_hp = $3, blue_base_hp = $4, status = $5, winner = $6, ended_at = CASE WHEN $5 = 'finished' THEN COALESCE(ended_at, now()) ELSE NULL END WHERE id = $1")
            .bind(match_id).bind(i64::try_from(state.tick)?)
            .bind(state.red_base_hp).bind(state.blue_base_hp)
            .bind(if state.is_finished() { "finished" } else { "active" })
            .bind(winner).execute(&self.pool).await?;
        Ok(())
    }

    pub async fn set_paused(&self, match_id: i64, tick: u64, paused: bool) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE matches SET paused = $2 WHERE id = $1")
            .bind(match_id)
            .bind(paused)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO operator_actions (match_id, action, tick_no) VALUES ($1, $2, $3)")
            .bind(match_id)
            .bind(if paused { "pause" } else { "resume" })
            .bind(i64::try_from(tick)?)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn history(&self) -> Result<History> {
        let matches = sqlx::query("SELECT round_no, status, tick_no, red_base_hp, blue_base_hp, winner, started_at::text AS started_at, ended_at::text AS ended_at FROM matches ORDER BY id DESC LIMIT 20")
            .fetch_all(&self.pool).await?.into_iter().map(|row| MatchHistory {
                round: row.get("round_no"), status: row.get("status"), tick: row.get("tick_no"),
                red_base_hp: row.get("red_base_hp"), blue_base_hp: row.get("blue_base_hp"),
                winner: row.get("winner"), started_at: row.get("started_at"), ended_at: row.get("ended_at"),
            }).collect();
        let events = sqlx::query("SELECT e.id, m.round_no, e.actor_key, e.kind, e.status, e.reason, e.tick_no, e.received_at::text AS received_at FROM ingested_events e JOIN matches m ON m.id = e.match_id ORDER BY e.id DESC LIMIT 50")
            .fetch_all(&self.pool).await?.into_iter().map(|row| EventHistory {
                id: row.get("id"), round: row.get("round_no"), actor_key: row.get("actor_key"),
                kind: row.get("kind"), status: row.get("status"), reason: row.get("reason"),
                tick: row.get("tick_no"), received_at: row.get("received_at"),
            }).collect();
        let operator_actions = sqlx::query("SELECT m.round_no, a.action, a.tick_no, a.created_at::text AS created_at FROM operator_actions a JOIN matches m ON m.id = a.match_id ORDER BY a.id DESC LIMIT 30")
            .fetch_all(&self.pool).await?.into_iter().map(|row| OperatorAction {
                round: row.get("round_no"), action: row.get("action"), tick: row.get("tick_no"), created_at: row.get("created_at"),
            }).collect();
        Ok(History {
            matches,
            events,
            operator_actions,
        })
    }
}

pub fn apply_action(
    state: &mut GameState,
    teams: &mut HashMap<String, Team>,
    rules: &Rules,
    action: Action,
) -> Result<()> {
    match action {
        Action::SelectTeam { user_id, team } => {
            teams.insert(user_id, team);
        }
        Action::VoteLane { user_id, lane } => {
            let team = *teams.get(&user_id).context("stored vote has no team")?;
            state
                .record_vote(user_id, team, lane)
                .map_err(|error| anyhow::anyhow!("invalid stored vote: {error:?}"))?;
        }
        Action::Game(command) => state.apply(rules, &[command]),
    }
    Ok(())
}
