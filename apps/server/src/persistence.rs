use std::collections::HashMap;

use anyhow::{Result, bail};
use event_gateway::{EventInput, EventKind};
use game_core::{GameState, Outcome, Rules, Team};
use sqlx::{PgPool, Row, postgres::PgPoolOptions};

use crate::Action;

#[derive(Clone)]
pub struct Database {
    pool: PgPool,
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
    ) -> Result<(i64, Rules, GameState, HashMap<String, Team>)> {
        let active = sqlx::query("SELECT id, round_no, tick_no, rules_json FROM matches WHERE status = 'active' ORDER BY id DESC LIMIT 1")
            .fetch_optional(&self.pool).await?;
        let Some(row) = active else {
            let (id, round) = self.create_next_match(default_rules).await?;
            return Ok((
                id,
                default_rules.clone(),
                GameState::new(round, default_rules),
                HashMap::new(),
            ));
        };
        let id: i64 = row.get("id");
        let round = u64::try_from(row.get::<i64, _>("round_no"))?;
        let saved_tick = u64::try_from(row.get::<i64, _>("tick_no"))?;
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
            apply_action(&mut state, &mut teams, &rules, action);
        }
        while state.tick < saved_tick {
            if state.is_finished() {
                bail!("saved tick after finished match");
            }
            state.step(&rules);
        }
        // Accepted commands committed just before a crash may be ahead of saved_tick.
        self.update_progress(id, &state).await?;
        Ok((id, rules, state, teams))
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
}

pub fn apply_action(
    state: &mut GameState,
    teams: &mut HashMap<String, Team>,
    rules: &Rules,
    action: Action,
) {
    match action {
        Action::SelectTeam { user_id, team } => {
            teams.insert(user_id, team);
        }
        Action::Game(command) => state.apply(rules, &[command]),
    }
}
