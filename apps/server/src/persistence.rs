use std::collections::HashMap;

use anyhow::{Context, Result, bail};
use event_gateway::{EventInput, EventKind};
use game_core::{Command, GameState, Outcome, Rules, Team};
use serde::Serialize;
use sqlx::{PgPool, Row, postgres::PgPoolOptions};

use crate::{
    Action, Runtime,
    operator_spawn::SpawnReceipt,
    series::{BreakTimer, RoundRecap, RoundTracker, SeriesKey},
};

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
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<serde_json::Value>,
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

    pub async fn load_or_create(&self, default_rules: Rules) -> Result<Runtime> {
        let mut runtime = Runtime::new(default_rules.clone());
        runtime.database = Some(self.clone());
        let current = sqlx::query(
            "SELECT id, round_no, tick_no, rules_json, paused, series_id, series_slot, series_attempt,
                    recap_json, next_round_at_ms, recap_remaining_ms
             FROM matches
             WHERE status = 'active'
                OR (recap_json IS NOT NULL AND id = (SELECT MAX(id) FROM matches))
             ORDER BY (status = 'active') DESC, id DESC LIMIT 1",
        ).fetch_optional(&self.pool).await?;
        let Some(row) = current else {
            let (id, round, series) = self.create_round(&default_rules, None, None).await?;
            runtime.install_round(Some(id), round, default_rules, series);
            return Ok(runtime);
        };
        let id: i64 = row.get("id");
        let round = u64::try_from(row.get::<i64, _>("round_no"))?;
        let saved_tick = u64::try_from(row.get::<i64, _>("tick_no"))?;
        let rules: Rules = serde_json::from_value(row.get("rules_json"))?;
        rules.validate().map_err(anyhow::Error::msg)?;
        let series = read_series_key(&row);
        anyhow::ensure!(
            rules.has_series() == series.is_some(),
            "missing or unexpected series for match {id}"
        );
        runtime.install_round(Some(id), round, rules, series);
        runtime.paused = row.get("paused");

        if let Some(key) = series {
            let joins = sqlx::query(
                "SELECT c.payload_json FROM match_commands c JOIN matches m ON m.id = c.match_id
                 WHERE m.series_id = $1 AND m.round_no < $2 AND c.payload_json->>'type' = 'select_team'
                 ORDER BY c.id",
            ).bind(key.id).bind(i64::try_from(round)?).fetch_all(&self.pool).await?;
            for join in joins {
                if let Action::SelectTeam { user_id, team } =
                    serde_json::from_value(join.get("payload_json"))?
                {
                    runtime.tracker.register(&user_id);
                    runtime.teams.insert(user_id, team);
                }
            }
            let series = runtime.series.as_mut().context("series state missing")?;
            let rounds = sqlx::query(
                "SELECT series_slot, recap_json FROM matches
                 WHERE series_id = $1 AND round_no < $2 AND recap_json IS NOT NULL ORDER BY round_no",
            ).bind(key.id).bind(i64::try_from(round)?).fetch_all(&self.pool).await?;
            for prior in rounds {
                let recap = serde_json::from_value(prior.get("recap_json"))?;
                series.record(prior.get("series_slot"), &recap);
            }
        }

        let rows = sqlx::query(
            "SELECT c.tick_no, e.actor_key, jsonb_agg(c.payload_json ORDER BY c.action_no) AS actions
             FROM match_commands c LEFT JOIN ingested_events e ON e.id = c.source_event_id
             WHERE c.match_id = $1 GROUP BY c.tick_no, e.id, c.operator_action_id ORDER BY c.tick_no, MIN(c.id)",
        ).bind(id).fetch_all(&self.pool).await?;
        for row in rows {
            let command_tick = u64::try_from(row.get::<i64, _>("tick_no"))?;
            while runtime.match_state.tick < command_tick {
                if runtime.match_state.is_finished() {
                    bail!("command after finished match");
                }
                runtime.step_match();
            }
            let actions = serde_json::from_value(row.get("actions"))?;
            let actor: Option<String> = row.get("actor_key");
            runtime.apply_actions(actor.as_deref(), actions)?;
        }
        while runtime.match_state.tick < saved_tick {
            if runtime.match_state.is_finished() {
                bail!("saved tick after finished match");
            }
            runtime.step_match();
        }

        if let Some(recap) = row.get::<Option<serde_json::Value>, _>("recap_json") {
            let recap: RoundRecap = serde_json::from_value(recap)?;
            anyhow::ensure!(
                runtime.match_state.outcome == Some(recap.outcome),
                "result changed on replay for match {id}"
            );
            let timer = read_break_timer(&row)?;
            let series = runtime.series.as_mut().context("recap without series")?;
            series.record(series.key.slot, &recap);
            series.current = Some((recap, timer));
        } else if runtime.series.is_some() && runtime.match_state.is_finished() {
            runtime.finish_series_round().await?;
        } else {
            // A committed event may be ahead of the last tick checkpoint.
            self.update_progress(id, &runtime.match_state).await?;
        }
        Ok(runtime)
    }

    pub async fn create_round(
        &self,
        rules: &Rules,
        key: Option<SeriesKey>,
        previous: Option<i64>,
    ) -> Result<(i64, u64, Option<SeriesKey>)> {
        rules.validate().map_err(anyhow::Error::msg)?;
        let mut tx = self.pool.begin().await?;
        if let Some(previous) = previous {
            sqlx::query("SELECT id FROM matches WHERE id = $1 FOR UPDATE")
                .bind(previous)
                .fetch_one(&mut *tx)
                .await?;
            let successor = sqlx::query(
                "SELECT id, round_no, series_id, series_slot, series_attempt FROM matches WHERE previous_match_id = $1",
            ).bind(previous).fetch_optional(&mut *tx).await?;
            if let Some(successor) = successor {
                tx.commit().await?;
                return round_identity(&successor);
            }
        }
        let key = if rules.has_series() && key.is_none() {
            let id = sqlx::query_scalar("INSERT INTO game_series DEFAULT VALUES RETURNING id")
                .fetch_one(&mut *tx)
                .await?;
            Some(SeriesKey::first(id))
        } else {
            key
        };
        let row = sqlx::query(
            "INSERT INTO matches (round_no, status, rules_json, series_id, series_slot, series_attempt, previous_match_id)
             VALUES ((SELECT COALESCE(MAX(round_no), 0) + 1 FROM matches), 'active', $1, $2, $3, $4, $5)
             RETURNING id, round_no, series_id, series_slot, series_attempt",
        ).bind(serde_json::to_value(rules)?)
         .bind(key.map(|key| key.id)).bind(key.map(|key| key.slot)).bind(key.map(|key| key.attempt))
         .bind(previous).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        round_identity(&row)
    }

    pub async fn finish_series_round(
        &self,
        id: i64,
        state: &GameState,
        recap: &RoundRecap,
        timer: BreakTimer,
    ) -> Result<BreakTimer> {
        let winner = match recap.outcome {
            Outcome::Red => "red",
            Outcome::Blue => "blue",
            Outcome::Draw => "draw",
        };
        let (deadline, remaining) = timer.columns();
        let updated = sqlx::query(
            "UPDATE matches SET status = 'finished', tick_no = $2, red_base_hp = $3, blue_base_hp = $4, winner = $5,
                    ended_at = now(), recap_json = $6, next_round_at_ms = $7, recap_remaining_ms = $8
             WHERE id = $1 AND status = 'active' AND series_id IS NOT NULL
             RETURNING next_round_at_ms, recap_remaining_ms",
        ).bind(id).bind(i64::try_from(state.tick)?).bind(state.red_base_hp).bind(state.blue_base_hp)
         .bind(winner).bind(serde_json::to_value(recap)?).bind(deadline).bind(remaining)
         .fetch_optional(&self.pool).await?;
        if let Some(row) = updated {
            return read_break_timer(&row);
        }
        // If the commit result was lost, keep the original countdown and immutable result.
        let row = sqlx::query(
            "SELECT recap_json, next_round_at_ms, recap_remaining_ms FROM matches WHERE id = $1 AND recap_json IS NOT NULL",
        ).bind(id).fetch_one(&self.pool).await?;
        let stored: RoundRecap = serde_json::from_value(row.get("recap_json"))?;
        anyhow::ensure!(&stored == recap, "recap changed on retry for match {id}");
        read_break_timer(&row)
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

    pub async fn record_operator_spawn(
        &self,
        match_id: i64,
        receipt: &SpawnReceipt,
        command: &Command,
    ) -> Result<Option<SpawnReceipt>> {
        let mut tx = self.pool.begin().await?;
        let tick = i64::try_from(receipt.tick)?;
        let request_id = &receipt.request.request_id;
        let action_id: Option<i64> = sqlx::query_scalar(
            "INSERT INTO operator_actions (match_id, action, tick_no, request_id, payload_json)
             VALUES ($1, 'spawn', $2, $3, $4) ON CONFLICT (request_id) DO NOTHING RETURNING id",
        )
        .bind(match_id)
        .bind(tick)
        .bind(request_id)
        .bind(serde_json::to_value(receipt)?)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some(action_id) = action_id {
            if receipt.spawned > 0 {
                sqlx::query(
                    "INSERT INTO match_commands (match_id, operator_action_id, tick_no, action_no, payload_json)
                     VALUES ($1, $2, $3, 0, $4)",
                ).bind(match_id).bind(action_id).bind(tick).bind(serde_json::to_value(Action::Game(command.clone()))?)
                 .execute(&mut *tx).await?;
            }
            tx.commit().await?;
            Ok(None)
        } else {
            let payload: serde_json::Value = sqlx::query_scalar(
                "SELECT payload_json FROM operator_actions WHERE request_id = $1",
            )
            .bind(request_id)
            .fetch_one(&mut *tx)
            .await?;
            tx.commit().await?;
            Ok(Some(serde_json::from_value(payload)?))
        }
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

    pub async fn set_paused(
        &self,
        match_id: i64,
        state: &GameState,
        paused: bool,
        timer: Option<BreakTimer>,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let (deadline, remaining) = timer.map(BreakTimer::columns).unwrap_or_default();
        let tick = i64::try_from(state.tick)?;
        sqlx::query("UPDATE matches SET paused = $2, next_round_at_ms = $3, recap_remaining_ms = $4, tick_no = $5, red_base_hp = $6, blue_base_hp = $7 WHERE id = $1")
            .bind(match_id)
            .bind(paused)
            .bind(deadline)
            .bind(remaining)
            .bind(tick)
            .bind(state.red_base_hp)
            .bind(state.blue_base_hp)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO operator_actions (match_id, action, tick_no) VALUES ($1, $2, $3)")
            .bind(match_id)
            .bind(if paused { "pause" } else { "resume" })
            .bind(tick)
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
        let operator_actions = sqlx::query("SELECT m.round_no, a.action, a.tick_no, a.created_at::text AS created_at, a.payload_json FROM operator_actions a JOIN matches m ON m.id = a.match_id ORDER BY a.id DESC LIMIT 30")
            .fetch_all(&self.pool).await?.into_iter().map(|row| OperatorAction {
                round: row.get("round_no"), action: row.get("action"), tick: row.get("tick_no"), created_at: row.get("created_at"), details: row.get("payload_json"),
            }).collect();
        Ok(History {
            matches,
            events,
            operator_actions,
        })
    }
}

fn read_series_key(row: &sqlx::postgres::PgRow) -> Option<SeriesKey> {
    row.get::<Option<i64>, _>("series_id").map(|id| SeriesKey {
        id,
        slot: row.get("series_slot"),
        attempt: row.get("series_attempt"),
    })
}

fn read_break_timer(row: &sqlx::postgres::PgRow) -> Result<BreakTimer> {
    match (row.get("next_round_at_ms"), row.get("recap_remaining_ms")) {
        (Some(deadline), None) => Ok(BreakTimer::Deadline(deadline)),
        (None, Some(remaining)) => Ok(BreakTimer::Paused(remaining)),
        _ => bail!("invalid recap countdown"),
    }
}

fn round_identity(row: &sqlx::postgres::PgRow) -> Result<(i64, u64, Option<SeriesKey>)> {
    Ok((
        row.get("id"),
        u64::try_from(row.get::<i64, _>("round_no"))?,
        read_series_key(row),
    ))
}

pub fn apply_actions(
    state: &mut GameState,
    teams: &mut HashMap<String, Team>,
    tracker: &mut RoundTracker,
    rules: &Rules,
    actor: Option<&str>,
    actions: Vec<Action>,
) -> Result<()> {
    let mut effective = false;
    let before_hp = (state.red_base_hp, state.blue_base_hp);
    for action in actions {
        match action {
            Action::SelectTeam { user_id, team } => {
                if rules.has_series() {
                    tracker.register(&user_id);
                }
                teams.insert(user_id, team);
            }
            Action::VoteLane { user_id, lane } => {
                let team = *teams.get(&user_id).context("stored vote has no team")?;
                state
                    .record_vote(user_id, team, lane)
                    .map_err(|error| anyhow::anyhow!("invalid stored vote: {error:?}"))?;
            }
            Action::VoteFlank { user_id, direction } => {
                let team = *teams
                    .get(&user_id)
                    .context("stored flank vote has no team")?;
                state
                    .record_flank_vote(user_id, team, direction)
                    .map_err(|error| anyhow::anyhow!("invalid stored flank vote: {error:?}"))?;
            }
            Action::Game(command) => effective |= state.apply(rules, &[command]),
        }
    }
    if rules.has_series() {
        if effective
            && let Some(actor) = actor
            && let Some(&team) = teams.get(actor)
        {
            tracker.support(actor, team);
        }
        if before_hp != (state.red_base_hp, state.blue_base_hp) {
            tracker.observe(state);
        }
    }
    Ok(())
}
