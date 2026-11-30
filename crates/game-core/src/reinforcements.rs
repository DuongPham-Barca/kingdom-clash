use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::{FIELD_WIDTH, GameState, Lane, Rules, Team, UnitKind};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Phase5aRules {
    pub first_vote_tick: u64,
    pub vote_duration_ticks: u64,
    pub vote_interval_ticks: u64,
    pub flag_open_tick: u64,
    pub flag_hold_ticks: u64,
    pub flag_min_x: i32,
    pub flag_max_x: i32,
}

impl Default for Phase5aRules {
    fn default() -> Self {
        Self {
            first_vote_tick: 100,
            vote_duration_ticks: 150,
            vote_interval_ticks: 300,
            flag_open_tick: 300,
            flag_hold_ticks: 30,
            flag_min_x: 450,
            flag_max_x: 550,
        }
    }
}

impl Phase5aRules {
    pub(crate) fn validate(&self) -> Result<(), &'static str> {
        if self.first_vote_tick == 0
            || self.vote_duration_ticks == 0
            || self.vote_interval_ticks <= self.vote_duration_ticks
            || self.flag_open_tick == 0
            || self.flag_hold_ticks == 0
            || self.flag_min_x < 0
            || self.flag_max_x > FIELD_WIDTH
            || self.flag_min_x > self.flag_max_x
        {
            return Err("invalid_phase_5a_config");
        }
        Ok(())
    }

    fn opens_at(&self, index: u64, max_ticks: u64) -> Option<(u64, u64)> {
        let open = self
            .first_vote_tick
            .checked_add(index.checked_mul(self.vote_interval_ticks)?)?;
        let close = open.checked_add(self.vote_duration_ticks)?;
        (close < max_ticks).then_some((open, close))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Reinforcements {
    pub vote: Option<Vote>,
    pub last_vote: Option<VoteResult>,
    pub flag: Flag,
    pub revision: u64,
    #[serde(skip)]
    ballots: HashMap<String, Lane>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Vote {
    pub index: u64,
    pub close_tick: u64,
    pub red: [usize; 3],
    pub blue: [usize; 3],
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct VoteResult {
    pub index: u64,
    pub tick: u64,
    pub red: Option<Deployment>,
    pub blue: Option<Deployment>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Deployment {
    pub lane: Lane,
    pub spawned: usize,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Flag {
    #[default]
    Waiting,
    Empty,
    Contested,
    Holding {
        team: Team,
        ticks: u64,
    },
    Captured {
        team: Team,
        tick: u64,
        spawned: usize,
    },
}

#[derive(Debug, Eq, PartialEq)]
pub enum VoteError {
    Closed,
    Unchanged,
}

impl GameState {
    pub fn closing_ballots(&self) -> Option<&HashMap<String, Lane>> {
        let phase = self.reinforcements.as_ref()?;
        (phase.vote.as_ref()?.close_tick == self.tick.saturating_add(1)).then_some(&phase.ballots)
    }

    pub fn check_vote(&self, user_id: &str, lane: Lane) -> Result<(), VoteError> {
        let phase = self.reinforcements.as_ref().ok_or(VoteError::Closed)?;
        if self.is_finished() || phase.vote.is_none() {
            return Err(VoteError::Closed);
        }
        if phase.ballots.get(user_id) == Some(&lane) {
            return Err(VoteError::Unchanged);
        }
        Ok(())
    }

    pub fn record_vote(
        &mut self,
        user_id: String,
        team: Team,
        lane: Lane,
    ) -> Result<(), VoteError> {
        self.check_vote(&user_id, lane)?;
        let phase = self.reinforcements.as_mut().expect("available phase");
        let vote = phase.vote.as_mut().expect("open vote");
        let counts = match team {
            Team::Red => &mut vote.red,
            Team::Blue => &mut vote.blue,
        };
        if let Some(previous) = phase.ballots.insert(user_id, lane) {
            counts[previous as usize] -= 1;
        }
        counts[lane as usize] += 1;
        phase.revision += 1;
        Ok(())
    }

    pub(crate) fn advance_objectives(&mut self, rules: &Rules) {
        // Sample the escort after combat and knockback, before any objective spawns.
        let delivery = self.advance_supply_cart(rules);
        let mut phase = self.reinforcements.take();
        if !self.is_finished()
            && let Some((config, phase)) = rules.phase_5a.as_ref().zip(phase.as_mut())
        {
            self.advance_flag(rules, config, &mut phase.flag);
        }
        if let Some(team) = delivery {
            self.deliver_supply_cart(rules, team);
        }

        let Some((config, mut phase)) = rules.phase_5a.as_ref().zip(phase) else {
            return;
        };
        if self.is_finished() {
            phase.vote = None;
            phase.ballots.clear();
        } else {
            if phase
                .vote
                .as_ref()
                .is_some_and(|vote| vote.close_tick == self.tick)
            {
                let vote = phase.vote.take().expect("vote being closed");
                phase.ballots.clear();
                let order = ((self.round.saturating_sub(1) % 3 + vote.index % 3) % 3) as usize;
                phase.last_vote = Some(VoteResult {
                    index: vote.index,
                    tick: self.tick,
                    red: self.deploy_vote(rules, Team::Red, vote.red, order),
                    blue: self.deploy_vote(rules, Team::Blue, vote.blue, order),
                });
            }
            let index = phase
                .last_vote
                .as_ref()
                .map_or(0, |result| result.index + 1);
            if let Some((open, close_tick)) = config.opens_at(index, rules.max_ticks)
                && open == self.tick
            {
                phase.vote = Some(Vote {
                    index,
                    close_tick,
                    red: [0; 3],
                    blue: [0; 3],
                });
            }
        }
        self.reinforcements = Some(phase);
    }

    fn deploy_vote(
        &mut self,
        rules: &Rules,
        team: Team,
        counts: [usize; 3],
        order: usize,
    ) -> Option<Deployment> {
        let highest = *counts.iter().max()?;
        if highest == 0 {
            return None;
        }
        let lane = (0..3)
            .map(|offset| (order + offset) % 3)
            .find(|&index| counts[index] == highest)
            .map(|index| Lane::ALL[index])?;
        let spawned = (0..2)
            .filter(|_| self.spawn(team, lane, UnitKind::Soldier, rules))
            .count();
        Some(Deployment { lane, spawned })
    }

    fn advance_flag(&mut self, rules: &Rules, config: &Phase5aRules, flag: &mut Flag) {
        if self.tick < config.flag_open_tick || matches!(flag, Flag::Captured { .. }) {
            return;
        }
        let mut red = false;
        let mut blue = false;
        for unit in self.units.iter().filter(|unit| {
            unit.lane == Lane::Middle && (config.flag_min_x..=config.flag_max_x).contains(&unit.x)
        }) {
            match unit.team {
                Team::Red => red = true,
                Team::Blue => blue = true,
            }
        }
        let team = match (red, blue) {
            (true, true) => {
                *flag = Flag::Contested;
                return;
            }
            (false, false) => {
                *flag = Flag::Empty;
                return;
            }
            (true, false) => Team::Red,
            (false, true) => Team::Blue,
        };
        let ticks = match *flag {
            Flag::Holding {
                team: previous,
                ticks,
            } if previous == team => ticks + 1,
            _ => 1,
        };
        *flag = if ticks >= config.flag_hold_ticks {
            let spawned = [UnitKind::Soldier, UnitKind::Soldier, UnitKind::Archer]
                .into_iter()
                .filter(|&kind| self.spawn(team, Lane::Middle, kind, rules))
                .count();
            Flag::Captured {
                team,
                tick: self.tick,
                spawned,
            }
        } else {
            Flag::Holding { team, ticks }
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules() -> Rules {
        Rules {
            wave_every_ticks: 0,
            ..Rules::default()
        }
    }

    #[test]
    fn vote_boundaries_changes_and_tie_rotation() {
        let rules = rules();
        let mut state = GameState::new(2, &rules);
        for _ in 0..99 {
            state.step(&rules);
        }
        assert_eq!(state.check_vote("r1", Lane::Top), Err(VoteError::Closed));
        state.step(&rules);
        for (viewer, team, lane) in [
            ("r1", Team::Red, Lane::Top),
            ("r2", Team::Red, Lane::Middle),
            ("r3", Team::Red, Lane::Bottom),
            ("b1", Team::Blue, Lane::Bottom),
        ] {
            state.record_vote(viewer.into(), team, lane).unwrap();
        }
        assert_eq!(state.check_vote("r1", Lane::Top), Err(VoteError::Unchanged));
        state
            .record_vote("r3".into(), Team::Red, Lane::Top)
            .unwrap();
        assert_eq!(
            state
                .reinforcements
                .as_ref()
                .unwrap()
                .vote
                .as_ref()
                .unwrap()
                .red,
            [2, 1, 0]
        );

        for _ in 100..249 {
            state.step(&rules);
        }
        state
            .record_vote("r3".into(), Team::Red, Lane::Bottom)
            .unwrap();
        state.step(&rules);
        assert_eq!(state.check_vote("r3", Lane::Top), Err(VoteError::Closed));
        let phase = state.reinforcements.as_ref().unwrap();
        let result = phase.last_vote.as_ref().unwrap();
        assert_eq!(
            result.red,
            Some(Deployment {
                lane: Lane::Middle,
                spawned: 2
            })
        );
        assert_eq!(
            result.blue,
            Some(Deployment {
                lane: Lane::Bottom,
                spawned: 2
            })
        );
        assert_eq!(state.units.len(), 4);
        assert!(phase.ballots.is_empty());

        for _ in 250..550 {
            state.step(&rules);
        }
        let result = state
            .reinforcements
            .as_ref()
            .unwrap()
            .last_vote
            .as_ref()
            .unwrap();
        assert_eq!((result.index, &result.red, &result.blue), (1, &None, &None));
    }

    #[test]
    fn full_windows_only_and_finishing_tick_cancels_vote() {
        let mut rules = Rules {
            max_ticks: 250,
            ..rules()
        };
        let mut state = GameState::new(1, &rules);
        state.tick = 99;
        state.step(&rules);
        assert_eq!(state.check_vote("r1", Lane::Top), Err(VoteError::Closed));

        rules.max_ticks = 251;
        let mut state = GameState::new(1, &rules);
        state.tick = 99;
        state.step(&rules);
        state
            .record_vote("r1".into(), Team::Red, Lane::Top)
            .unwrap();
        state.tick = 249;
        assert!(state.spawn(Team::Red, Lane::Top, UnitKind::Soldier, &rules));
        state.units[0].x = 960;
        state.blue_base_hp = 1;
        state.step(&rules);
        let phase = state.reinforcements.as_ref().unwrap();
        assert!(state.outcome.is_some() && phase.vote.is_none() && phase.last_vote.is_none());
        assert_eq!(state.units.len(), 1);
    }

    #[test]
    fn flag_resets_on_contest_and_empty_then_captures_once() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        state.tick = 298;
        assert!(state.spawn(Team::Red, Lane::Middle, UnitKind::Tank, &rules));
        state.units[0].x = 490;
        state.step(&rules);
        assert_eq!(state.reinforcements.as_ref().unwrap().flag, Flag::Waiting);
        state.step(&rules);
        assert_eq!(
            state.reinforcements.as_ref().unwrap().flag,
            Flag::Holding {
                team: Team::Red,
                ticks: 1
            }
        );

        assert!(state.spawn(Team::Blue, Lane::Middle, UnitKind::Tank, &rules));
        state.units[1].x = 510;
        state.step(&rules);
        assert_eq!(state.reinforcements.as_ref().unwrap().flag, Flag::Contested);
        state.units.clear();
        state.step(&rules);
        assert_eq!(state.reinforcements.as_ref().unwrap().flag, Flag::Empty);

        assert!(state.spawn(Team::Blue, Lane::Middle, UnitKind::Tank, &rules));
        state.units[0].x = 540;
        for _ in 0..29 {
            state.step(&rules);
        }
        assert_eq!(
            state.reinforcements.as_ref().unwrap().flag,
            Flag::Holding {
                team: Team::Blue,
                ticks: 29
            }
        );
        state.step(&rules);
        let captured = Flag::Captured {
            team: Team::Blue,
            tick: state.tick,
            spawned: 3,
        };
        assert_eq!(state.reinforcements.as_ref().unwrap().flag, captured);
        assert_eq!(
            state.units.iter().map(|unit| unit.kind).collect::<Vec<_>>(),
            [
                UnitKind::Tank,
                UnitKind::Soldier,
                UnitKind::Soldier,
                UnitKind::Archer
            ]
        );
        for _ in 0..30 {
            state.step(&rules);
        }
        assert_eq!(state.reinforcements.as_ref().unwrap().flag, captured);
        assert_eq!(state.units.len(), 4);
    }

    #[test]
    fn flag_has_priority_when_spawn_capacity_is_shared() {
        let mut rules = Rules {
            max_units_per_team: 2,
            ..rules()
        };
        let config = rules.phase_5a.as_mut().unwrap();
        config.flag_open_tick = 250;
        config.flag_hold_ticks = 1;
        let mut state = GameState::new(1, &rules);
        state.tick = 99;
        state.step(&rules);
        state
            .record_vote("r1".into(), Team::Red, Lane::Top)
            .unwrap();
        assert!(state.spawn(Team::Red, Lane::Middle, UnitKind::Tank, &rules));
        state.units[0].x = 500;
        state.tick = 249;
        state.step(&rules);

        let phase = state.reinforcements.as_ref().unwrap();
        assert_eq!(
            phase.flag,
            Flag::Captured {
                team: Team::Red,
                tick: 250,
                spawned: 1
            }
        );
        assert_eq!(
            phase.last_vote.as_ref().unwrap().red,
            Some(Deployment {
                lane: Lane::Top,
                spawned: 0
            })
        );
        assert_eq!(state.units[1].x, 30);
    }

    #[test]
    fn version_one_has_no_voting_or_flag() {
        let rules = Rules {
            version: 1,
            phase_5a: None,
            phase_5b: None,
            phase_5d: None,
            phase_5e: None,
            phase_5f: None,
            ..rules()
        };
        assert!(rules.validate().is_ok());
        let mut state = GameState::new(1, &rules);
        for _ in 0..400 {
            state.step(&rules);
        }
        assert!(state.reinforcements.is_none());
        assert_eq!(state.check_vote("r1", Lane::Top), Err(VoteError::Closed));
    }
}
