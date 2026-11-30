use std::{
    collections::{BTreeMap, HashMap},
    time::{SystemTime, UNIX_EPOCH},
};

use game_core::{GameState, Outcome, Rules, Team};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SeriesKey {
    pub id: i64,
    pub slot: i32,
    pub attempt: i32,
}

impl SeriesKey {
    pub fn first(id: i64) -> Self {
        Self {
            id,
            slot: 1,
            attempt: 1,
        }
    }

    pub fn after(self, outcome: Outcome) -> Self {
        if outcome == Outcome::Draw {
            Self {
                attempt: self.attempt + 1,
                ..self
            }
        } else {
            Self {
                slot: self.slot + 1,
                attempt: 1,
                ..self
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BreakTimer {
    Deadline(i64),
    Paused(i64),
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

impl BreakTimer {
    pub fn new(series_finished: bool) -> Self {
        let duration = if series_finished { 12_000 } else { 6_000 };
        Self::Deadline(now_ms() + duration)
    }

    pub fn remaining_ms(self) -> i64 {
        match self {
            Self::Deadline(deadline) => (deadline - now_ms()).max(0),
            Self::Paused(remaining) => remaining,
        }
    }

    pub fn set_paused(self, paused: bool) -> Self {
        let remaining = self.remaining_ms();
        if paused {
            Self::Paused(remaining)
        } else {
            Self::Deadline(now_ms() + remaining)
        }
    }

    pub fn columns(self) -> (Option<i64>, Option<i64>) {
        match self {
            Self::Deadline(deadline) => (Some(deadline), None),
            Self::Paused(remaining) => (None, Some(remaining)),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct HpMoment {
    tick: u64,
    red_hp: i32,
    blue_hp: i32,
}

fn side(team: Team) -> usize {
    match team {
        Team::Red => 0,
        Team::Blue => 1,
    }
}

fn winner(outcome: Outcome) -> Option<Team> {
    match outcome {
        Outcome::Red => Some(Team::Red),
        Outcome::Blue => Some(Team::Blue),
        Outcome::Draw => None,
    }
}

impl HpMoment {
    fn difference(self, team: Team) -> i32 {
        match team {
            Team::Red => self.red_hp - self.blue_hp,
            Team::Blue => self.blue_hp - self.red_hp,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Highlight {
    slot: i32,
    team: Team,
    deficit: i32,
    behind: HpMoment,
    ahead: HpMoment,
}

#[derive(Clone, Copy, Default)]
struct Comeback {
    behind: Option<HpMoment>,
    ahead: Option<HpMoment>,
}

impl Comeback {
    fn observe(&mut self, team: Team, moment: HpMoment) {
        let difference = moment.difference(team);
        if difference < 0
            && self
                .behind
                .is_none_or(|past| difference < past.difference(team))
        {
            self.behind = Some(moment);
            self.ahead = None;
        } else if difference > 0 && self.behind.is_some() && self.ahead.is_none() {
            self.ahead = Some(moment);
        }
    }

    fn highlight(self, slot: i32, team: Team, base_hp: i32) -> Option<Highlight> {
        let behind = self.behind?;
        let ahead = self.ahead?;
        let deficit = -behind.difference(team);
        (deficit > (base_hp - 1) / 5).then_some(Highlight {
            slot,
            team,
            deficit,
            behind,
            ahead,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Contribution {
    player: u64,
    team: Team,
    votes: u32,
    support: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct Award {
    name: String,
    team: Team,
    points: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct Awards {
    tactician: Option<Award>,
    supporter: Option<Award>,
}

fn award<'a>(
    entries: impl Iterator<Item = &'a Contribution>,
    points: impl Fn(&Contribution) -> u32,
) -> Option<Award> {
    let leader = entries
        .filter(|entry| points(entry) > 0)
        .max_by_key(|entry| (points(entry), std::cmp::Reverse(entry.player)))?;
    Some(Award {
        name: format!("Người xem {:02}", leader.player),
        team: leader.team,
        points: points(leader),
    })
}

fn awards<'a>(entries: impl Iterator<Item = &'a Contribution> + Clone) -> Awards {
    Awards {
        tactician: award(entries.clone(), |entry| entry.votes),
        supporter: award(entries, |entry| entry.support),
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct RoundRecap {
    pub outcome: Outcome,
    highlight: Option<Highlight>,
    contributions: Vec<Contribution>,
}

#[derive(Default)]
pub(crate) struct RoundTracker {
    joins: HashMap<String, u64>,
    contributions: BTreeMap<u64, Contribution>,
    comeback: [Comeback; 2],
}

impl RoundTracker {
    pub fn register(&mut self, user: &str) {
        if !self.joins.contains_key(user) {
            self.joins
                .insert(user.to_owned(), self.joins.len() as u64 + 1);
        }
    }

    pub fn reset_round(&mut self) {
        self.contributions.clear();
        self.comeback = [Comeback::default(); 2];
    }

    pub fn observe(&mut self, state: &GameState) {
        let moment = HpMoment {
            tick: state.tick,
            red_hp: state.red_base_hp,
            blue_hp: state.blue_base_hp,
        };
        for team in [Team::Red, Team::Blue] {
            self.comeback[side(team)].observe(team, moment);
        }
    }

    fn contribution(&mut self, actor: &str, team: Team) -> Option<&mut Contribution> {
        let player = *self.joins.get(actor)?;
        Some(self.contributions.entry(player).or_insert(Contribution {
            player,
            team,
            votes: 0,
            support: 0,
        }))
    }

    pub fn support(&mut self, actor: &str, team: Team) {
        if let Some(entry) = self.contribution(actor, team) {
            entry.support = (entry.support + 1).min(3);
        }
    }

    pub fn step(&mut self, state: &mut GameState, teams: &HashMap<String, Team>, rules: &Rules) {
        let ballots = if rules.has_series() {
            state.closing_ballots().cloned()
        } else {
            None
        };
        state.step(rules);
        if !rules.has_series() {
            return;
        }
        self.observe(state);
        let vote = state
            .reinforcements
            .as_ref()
            .and_then(|phase| phase.last_vote.as_ref())
            .filter(|vote| vote.tick == state.tick);
        if let Some((ballots, vote)) = ballots.zip(vote) {
            for (user, lane) in ballots {
                let Some(&team) = teams.get(&user) else {
                    continue;
                };
                let deployment = match team {
                    Team::Red => &vote.red,
                    Team::Blue => &vote.blue,
                };
                if deployment
                    .as_ref()
                    .is_some_and(|deployment| deployment.lane == lane && deployment.spawned > 0)
                    && let Some(entry) = self.contribution(&user, team)
                {
                    entry.votes += 1;
                }
            }
        }
    }

    pub fn recap(&self, slot: i32, outcome: Outcome, rules: &Rules) -> RoundRecap {
        RoundRecap {
            outcome,
            highlight: winner(outcome)
                .and_then(|team| self.comeback[side(team)].highlight(slot, team, rules.base_hp)),
            contributions: self.contributions.values().cloned().collect(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct DecisiveGame {
    slot: i32,
    winner: Team,
}

#[derive(Serialize)]
struct RecapView {
    outcome: Outcome,
    highlight: Option<Highlight>,
    awards: Awards,
    remaining_seconds: i64,
}

#[derive(Serialize)]
pub(crate) struct SeriesView {
    id: i64,
    slot: i32,
    attempt: i32,
    red_wins: u8,
    blue_wins: u8,
    winner: Option<Team>,
    games: Vec<DecisiveGame>,
    draws: [u64; 3],
    highlight: Option<Highlight>,
    awards: Option<Awards>,
    recap: Option<RecapView>,
}

pub(crate) struct Series {
    pub key: SeriesKey,
    pub current: Option<(RoundRecap, BreakTimer)>,
    wins: [u8; 2],
    draws: [u64; 3],
    games: Vec<DecisiveGame>,
    highlight: Option<Highlight>,
    contributions: BTreeMap<u64, Contribution>,
}

impl Series {
    pub fn new(key: SeriesKey) -> Self {
        Self {
            key,
            current: None,
            wins: [0; 2],
            draws: [0; 3],
            games: Vec::new(),
            highlight: None,
            contributions: BTreeMap::new(),
        }
    }

    pub fn record(&mut self, slot: i32, recap: &RoundRecap) {
        let Some(team) = winner(recap.outcome) else {
            self.draws[(slot - 1) as usize] += 1;
            return;
        };
        self.wins[side(team)] += 1;
        self.games.push(DecisiveGame { slot, winner: team });
        if let Some(candidate) = &recap.highlight
            && self
                .highlight
                .as_ref()
                .is_none_or(|past| candidate.deficit > past.deficit)
        {
            self.highlight = Some(candidate.clone());
        }
        for contribution in &recap.contributions {
            self.contributions
                .entry(contribution.player)
                .and_modify(|total| {
                    total.votes += contribution.votes;
                    total.support += contribution.support;
                })
                .or_insert_with(|| contribution.clone());
        }
    }

    pub fn would_finish(&self, outcome: Outcome) -> bool {
        winner(outcome).is_some_and(|team| self.wins[side(team)] == 1)
    }

    pub fn champion(&self) -> Option<Team> {
        [Team::Red, Team::Blue]
            .into_iter()
            .find(|&team| self.wins[side(team)] == 2)
    }

    pub fn view(&self) -> SeriesView {
        let winner = self.champion();
        SeriesView {
            id: self.key.id,
            slot: self.key.slot,
            attempt: self.key.attempt,
            red_wins: self.wins[0],
            blue_wins: self.wins[1],
            winner,
            games: self.games.clone(),
            draws: self.draws,
            highlight: winner.and(self.highlight.clone()),
            awards: winner.map(|_| awards(self.contributions.values())),
            recap: self.current.as_ref().map(|(recap, timer)| RecapView {
                outcome: recap.outcome,
                highlight: recap.highlight.clone(),
                awards: awards(recap.contributions.iter()),
                remaining_seconds: (timer.remaining_ms() + 999) / 1000,
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use game_core::{Lane, Phase5aRules};

    fn observe(tracker: &mut RoundTracker, state: &mut GameState, tick: u64, red: i32, blue: i32) {
        state.tick = tick;
        state.red_base_hp = red;
        state.blue_base_hp = blue;
        tracker.observe(state);
    }

    #[test]
    fn comeback_uses_deepest_deficit_and_first_strict_lead() {
        let rules = Rules::default();
        let mut state = GameState::new(1, &rules);
        let mut tracker = RoundTracker::default();
        observe(&mut tracker, &mut state, 10, 801, 1000);
        observe(&mut tracker, &mut state, 20, 801, 800);
        assert!(tracker.recap(1, Outcome::Red, &rules).highlight.is_none());

        observe(&mut tracker, &mut state, 30, 700, 900);
        observe(&mut tracker, &mut state, 31, 700, 900);
        observe(&mut tracker, &mut state, 32, 699, 699);
        assert!(tracker.recap(1, Outcome::Red, &rules).highlight.is_none());
        observe(&mut tracker, &mut state, 33, 699, 698);
        observe(&mut tracker, &mut state, 34, 698, 600);
        let highlight = tracker.recap(1, Outcome::Red, &rules).highlight.unwrap();
        assert_eq!(
            (
                highlight.deficit,
                highlight.behind.tick,
                highlight.ahead.tick
            ),
            (200, 30, 33)
        );
        assert!(tracker.recap(1, Outcome::Draw, &rules).highlight.is_none());
    }

    #[test]
    fn final_vote_only_counts_if_reinforcements_spawn() {
        let mut rules = Rules {
            wave_every_ticks: 0,
            phase_5a: Some(Phase5aRules {
                first_vote_tick: 1,
                vote_duration_ticks: 2,
                ..Phase5aRules::default()
            }),
            ..Rules::default()
        };
        let mut tracker = RoundTracker::default();
        let teams = HashMap::from([
            ("first".into(), Team::Red),
            ("second".into(), Team::Red),
            ("third".into(), Team::Blue),
        ]);
        for user in ["first", "second", "third"] {
            tracker.register(user);
        }
        for filled in [true, false] {
            tracker.reset_round();
            rules.max_units_per_team = 2;
            let mut state = GameState::new(1, &rules);
            if filled {
                state.apply(
                    &rules,
                    &[game_core::Command::Spawn {
                        team: Team::Red,
                        lane: Lane::Top,
                        kind: game_core::UnitKind::Soldier,
                        count: 2,
                    }],
                );
            }
            tracker.step(&mut state, &teams, &rules);
            state
                .record_vote("first".into(), Team::Red, Lane::Top)
                .unwrap();
            state
                .record_vote("second".into(), Team::Red, Lane::Top)
                .unwrap();
            state
                .record_vote("first".into(), Team::Red, Lane::Bottom)
                .unwrap();
            state
                .record_vote("third".into(), Team::Blue, Lane::Middle)
                .unwrap();
            tracker.step(&mut state, &teams, &rules);
            tracker.step(&mut state, &teams, &rules);
            let recap = tracker.recap(1, Outcome::Red, &rules);
            let scorers: Vec<_> = recap
                .contributions
                .iter()
                .map(|entry| (entry.player, entry.votes))
                .collect();
            assert_eq!(
                scorers,
                if filled {
                    vec![(3, 1)]
                } else {
                    vec![(2, 1), (3, 1)]
                }
            );
        }
    }

    #[test]
    fn a_draw_replays_same_slot_and_excludes_contributions_from_series() {
        let rules = Rules::default();
        let mut tracker = RoundTracker::default();
        let mut series = Series::new(SeriesKey::first(1));
        tracker.register("first");
        tracker.register("second");
        for _ in 0..5 {
            tracker.support("second", Team::Blue);
        }
        let draw = tracker.recap(1, Outcome::Draw, &rules);
        assert_eq!(
            awards(draw.contributions.iter()).supporter.unwrap().points,
            3
        );
        series.record(1, &draw);
        series.key = series.key.after(Outcome::Draw);
        assert_eq!(
            series.key,
            SeriesKey {
                id: 1,
                slot: 1,
                attempt: 2
            }
        );
        assert!(series.contributions.is_empty());

        tracker.reset_round();
        tracker.support("second", Team::Blue);
        tracker.support("first", Team::Red);
        let won = tracker.recap(1, Outcome::Red, &rules);
        series.record(1, &won);
        assert!(series.would_finish(Outcome::Red));
        series.key = series.key.after(Outcome::Red);
        assert_eq!((series.key.slot, series.key.attempt), (2, 1));
        series.record(2, &tracker.recap(2, Outcome::Red, &rules));
        let view = series.view();
        assert_eq!(
            (view.red_wins, view.blue_wins, view.winner),
            (2, 0, Some(Team::Red))
        );
        assert_eq!(view.draws, [1, 0, 0]);
        let top = view.awards.unwrap().supporter.unwrap();
        assert_eq!((top.name.as_str(), top.points), ("Người xem 01", 2));
    }
}
