use std::{cmp::Ordering, collections::HashMap};

use serde::{Deserialize, Serialize};

use crate::{FIELD_WIDTH, GameState, Lane, Rules, Team, Unit, UnitKind, VoteError};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlankRules {
    pub opens_before_end: u64,
    pub closes_before_end: u64,
    pub moves_before_end: u64,
    pub min_x: i32,
    pub max_x: i32,
    pub max_units: usize,
}

impl Default for FlankRules {
    fn default() -> Self {
        Self {
            opens_before_end: 700,
            closes_before_end: 550,
            moves_before_end: 530,
            min_x: 350,
            max_x: 650,
            max_units: 3,
        }
    }
}

impl FlankRules {
    pub(crate) fn validate(&self) -> Result<(), &'static str> {
        if self.moves_before_end == 0
            || self.moves_before_end >= self.closes_before_end
            || self.closes_before_end >= self.opens_before_end
            || !(0 < self.min_x && self.min_x < self.max_x && self.max_x < FIELD_WIDTH)
            || !(1..=3).contains(&self.max_units)
        {
            return Err("invalid_phase_5f_config");
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FlankDirection {
    Top,
    Bottom,
}

impl FlankDirection {
    fn lane(self) -> Lane {
        match self {
            Self::Top => Lane::Top,
            Self::Bottom => Lane::Bottom,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FlankStatus {
    Waiting,
    Open,
    Announced,
    Resolved,
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlankResult {
    pub tick: u64,
    #[serde(flatten)]
    pub outcome: FlankOutcome,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum FlankOutcome {
    NoVotes,
    Tied,
    Insufficient,
    Transferred { unit_ids: Vec<u64> },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlankSide {
    pub top: usize,
    pub bottom: usize,
    pub target: Option<FlankDirection>,
    pub result: Option<FlankResult>,
}

impl FlankSide {
    fn votes(&mut self, direction: FlankDirection) -> &mut usize {
        match direction {
            FlankDirection::Top => &mut self.top,
            FlankDirection::Bottom => &mut self.bottom,
        }
    }

    fn announce(&mut self, tick: u64) {
        self.target = match self.top.cmp(&self.bottom) {
            Ordering::Greater => Some(FlankDirection::Top),
            Ordering::Less => Some(FlankDirection::Bottom),
            Ordering::Equal => {
                let outcome = if self.top == 0 {
                    FlankOutcome::NoVotes
                } else {
                    FlankOutcome::Tied
                };
                self.result = Some(FlankResult { tick, outcome });
                None
            }
        };
    }

    fn execute(&mut self, team: Team, units: &mut [Unit], tick: u64, config: &FlankRules) {
        let Some(target) = self.target else {
            return;
        };
        let mut eligible: Vec<_> = units
            .iter_mut()
            .filter(|unit| {
                unit.team == team
                    && unit.hp > 0
                    && unit.lane == Lane::Middle
                    && (config.min_x..=config.max_x).contains(&unit.x)
                    && matches!(
                        unit.kind,
                        UnitKind::Soldier | UnitKind::Archer | UnitKind::Tank
                    )
            })
            .collect();
        eligible.sort_unstable_by_key(|unit| (unit.x.abs_diff(FIELD_WIDTH / 2), unit.id));
        let unit_ids: Vec<_> = eligible
            .into_iter()
            .take(config.max_units)
            .map(|unit| {
                unit.lane = target.lane();
                unit.id
            })
            .collect();
        let outcome = if unit_ids.is_empty() {
            FlankOutcome::Insufficient
        } else {
            FlankOutcome::Transferred { unit_ids }
        };
        self.result = Some(FlankResult { tick, outcome });
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlankSwitch {
    pub opens_tick: u64,
    pub closes_tick: u64,
    pub moves_tick: u64,
    pub status: FlankStatus,
    pub revision: u64,
    pub red: FlankSide,
    pub blue: FlankSide,
    #[serde(skip)]
    ballots: HashMap<String, FlankDirection>,
}

impl FlankSwitch {
    pub(crate) fn new(max_ticks: u64, config: &FlankRules) -> Option<Self> {
        (max_ticks > config.opens_before_end).then(|| Self {
            opens_tick: max_ticks - config.opens_before_end,
            closes_tick: max_ticks - config.closes_before_end,
            moves_tick: max_ticks - config.moves_before_end,
            status: FlankStatus::Waiting,
            revision: 0,
            red: FlankSide::default(),
            blue: FlankSide::default(),
            ballots: HashMap::new(),
        })
    }

    pub(crate) fn cancel(&mut self) {
        if self.status != FlankStatus::Resolved {
            self.status = FlankStatus::Cancelled;
            self.ballots.clear();
            self.red.target = None;
            self.blue.target = None;
        }
    }
}

impl GameState {
    pub fn check_flank_vote(
        &self,
        user_id: &str,
        direction: FlankDirection,
    ) -> Result<(), VoteError> {
        let flank = self.flank_switch.as_ref().ok_or(VoteError::Closed)?;
        if self.is_finished() || flank.status != FlankStatus::Open {
            return Err(VoteError::Closed);
        }
        if flank.ballots.get(user_id) == Some(&direction) {
            return Err(VoteError::Unchanged);
        }
        Ok(())
    }

    pub fn record_flank_vote(
        &mut self,
        user_id: String,
        team: Team,
        direction: FlankDirection,
    ) -> Result<(), VoteError> {
        self.check_flank_vote(&user_id, direction)?;
        let flank = self.flank_switch.as_mut().expect("open flank vote");
        let side = match team {
            Team::Red => &mut flank.red,
            Team::Blue => &mut flank.blue,
        };
        if let Some(previous) = flank.ballots.insert(user_id, direction) {
            *side.votes(previous) -= 1;
        }
        *side.votes(direction) += 1;
        flank.revision += 1;
        Ok(())
    }

    pub(crate) fn advance_flank_switch(&mut self, rules: &Rules) {
        let Some((flank, config)) = self.flank_switch.as_mut().zip(rules.phase_5f.as_ref()) else {
            return;
        };
        match flank.status {
            FlankStatus::Waiting if self.tick == flank.opens_tick => {
                flank.status = FlankStatus::Open
            }
            FlankStatus::Open if self.tick == flank.closes_tick => {
                flank.ballots.clear();
                flank.red.announce(self.tick);
                flank.blue.announce(self.tick);
                flank.status = if flank.red.target.is_some() || flank.blue.target.is_some() {
                    FlankStatus::Announced
                } else {
                    FlankStatus::Resolved
                };
            }
            FlankStatus::Announced if self.tick == flank.moves_tick => {
                for (team, side) in [(Team::Red, &mut flank.red), (Team::Blue, &mut flank.blue)] {
                    side.execute(team, &mut self.units, self.tick, config);
                }
                flank.status = FlankStatus::Resolved;
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CartControl, CartStatus, SupplyCartRules};

    fn rules() -> Rules {
        Rules {
            wave_every_ticks: 0,
            ..Rules::default()
        }
    }

    fn step_to(state: &mut GameState, rules: &Rules, tick: u64) {
        while state.tick < tick && !state.is_finished() {
            state.step(rules);
        }
        assert_eq!(state.tick, tick);
    }

    fn flank(state: &GameState) -> &FlankSwitch {
        state.flank_switch.as_ref().unwrap()
    }

    fn vote(state: &mut GameState, actor: &str, team: Team, direction: FlankDirection) {
        state
            .record_flank_vote(actor.into(), team, direction)
            .unwrap();
    }

    fn spawn_at(state: &mut GameState, rules: &Rules, team: Team, kind: UnitKind, x: i32) -> u64 {
        assert!(state.spawn(team, Lane::Middle, kind, rules));
        let unit = state.units.last_mut().unwrap();
        unit.x = x;
        unit.id
    }

    #[test]
    fn votes_are_independent_replaceable_and_obey_tick_boundaries() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        assert_eq!(
            (
                flank(&state).opens_tick,
                flank(&state).closes_tick,
                flank(&state).moves_tick
            ),
            (1100, 1250, 1270)
        );
        step_to(&mut state, &rules, 1099);
        assert_eq!(
            state.check_flank_vote("red", FlankDirection::Top),
            Err(VoteError::Closed)
        );
        state.step(&rules);
        vote(&mut state, "red", Team::Red, FlankDirection::Top);
        state
            .record_vote("red".into(), Team::Red, Lane::Top)
            .unwrap();
        assert_eq!(
            state.check_flank_vote("red", FlankDirection::Top),
            Err(VoteError::Unchanged)
        );
        vote(&mut state, "blue", Team::Blue, FlankDirection::Bottom);
        step_to(&mut state, &rules, 1249);
        vote(&mut state, "red", Team::Red, FlankDirection::Bottom);
        assert_eq!(
            (
                flank(&state).red.top,
                flank(&state).red.bottom,
                flank(&state).revision
            ),
            (0, 1, 3)
        );
        let prior = state
            .reinforcements
            .as_ref()
            .unwrap()
            .last_vote
            .as_ref()
            .unwrap();
        assert_eq!(prior.red.as_ref().unwrap().spawned, 2);
        state.step(&rules);
        assert_eq!(
            state.check_flank_vote("red", FlankDirection::Top),
            Err(VoteError::Closed)
        );
        assert_eq!(flank(&state).status, FlankStatus::Announced);
        assert_eq!(flank(&state).red.target, Some(FlankDirection::Bottom));
        assert_eq!(flank(&state).blue.target, Some(FlankDirection::Bottom));
        assert!(flank(&state).red.result.is_none());
    }

    #[test]
    fn ties_and_empty_ballots_keep_the_formation() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        step_to(&mut state, &rules, 1100);
        vote(&mut state, "red-1", Team::Red, FlankDirection::Top);
        vote(&mut state, "red-2", Team::Red, FlankDirection::Bottom);
        step_to(&mut state, &rules, 1250);
        assert_eq!(flank(&state).status, FlankStatus::Resolved);
        assert_eq!(
            flank(&state).red.result,
            Some(FlankResult {
                tick: 1250,
                outcome: FlankOutcome::Tied
            })
        );
        assert_eq!(
            flank(&state).blue.result,
            Some(FlankResult {
                tick: 1250,
                outcome: FlankOutcome::NoVotes
            })
        );
        step_to(&mut state, &rules, 1271);
        assert!(state.units.is_empty());
        assert_eq!(
            flank(&GameState::new(2, &rules)).status,
            FlankStatus::Waiting
        );
    }

    #[test]
    fn at_capacity_moves_only_the_three_closest_with_stable_id_ties() {
        let rules = Rules {
            max_units_per_team: 8,
            ..rules()
        };
        let mut state = GameState::new(1, &rules);
        step_to(&mut state, &rules, 1100);
        vote(&mut state, "red", Team::Red, FlankDirection::Top);
        step_to(&mut state, &rules, 1269);
        let first = spawn_at(&mut state, &rules, Team::Red, UnitKind::Soldier, 485);
        let second = spawn_at(&mut state, &rules, Team::Red, UnitKind::Archer, 506);
        let third = spawn_at(&mut state, &rules, Team::Red, UnitKind::Tank, 348);
        let _other_edge = spawn_at(&mut state, &rules, Team::Red, UnitKind::Tank, 648);
        spawn_at(&mut state, &rules, Team::Red, UnitKind::Soldier, 646);
        spawn_at(&mut state, &rules, Team::Red, UnitKind::Tank, 346);
        spawn_at(&mut state, &rules, Team::Red, UnitKind::Hero, 496);
        spawn_at(&mut state, &rules, Team::Red, UnitKind::GiantWarlord, 497);
        assert_eq!(state.units.len(), rules.max_units_per_team);
        state.units[0].hp = 49;
        state.units[0].cooldown = 8;
        assert!(state.units.iter().all(|unit| unit.lane == Lane::Middle));

        let mut expected = state.clone();
        expected.flank_switch = None;
        expected.step(&rules);
        for unit in expected.units.iter_mut().take(3) {
            unit.lane = Lane::Top;
        }
        state.step(&rules);
        assert_eq!(
            state.units, expected.units,
            "chỉ tuyến của đúng ba ID được đổi"
        );
        assert_eq!(
            flank(&state).red.result,
            Some(FlankResult {
                tick: 1270,
                outcome: FlankOutcome::Transferred {
                    unit_ids: vec![first, second, third]
                }
            })
        );
        let result = flank(&state).red.result.clone();
        state.step(&rules);
        assert_eq!(flank(&state).red.result, result);
        assert_eq!(
            state
                .units
                .iter()
                .filter(|unit| unit.lane == Lane::Top)
                .count(),
            3
        );
    }

    #[test]
    fn combat_deaths_are_excluded_and_the_cart_counts_arrivals_from_next_tick() {
        let rules = Rules {
            phase_5d: Some(SupplyCartRules {
                spawn_tick: 1268,
                expires_tick: 1280,
                ..SupplyCartRules::default()
            }),
            ..rules()
        };
        for (count, expect_ids) in [(0, 0), (1, 1), (2, 2)] {
            let mut state = GameState::new(1, &rules);
            step_to(&mut state, &rules, 1100);
            vote(&mut state, "red", Team::Red, FlankDirection::Bottom);
            step_to(&mut state, &rules, 1269);
            let killed = spawn_at(&mut state, &rules, Team::Red, UnitKind::Soldier, 490);
            state.units[0].hp = 1;
            spawn_at(&mut state, &rules, Team::Blue, UnitKind::Soldier, 500);
            for _ in 0..count {
                spawn_at(&mut state, &rules, Team::Red, UnitKind::Soldier, 434);
            }
            state.step(&rules);
            assert!(!state.units.iter().any(|unit| unit.id == killed));
            assert_eq!(
                state.supply_cart.as_ref().unwrap().status,
                CartStatus::Active {
                    control: CartControl::Idle
                }
            );
            let moved = &flank(&state).red.result.as_ref().unwrap().outcome;
            if expect_ids == 0 {
                assert_eq!(*moved, FlankOutcome::Insufficient);
            } else {
                let FlankOutcome::Transferred { unit_ids } = moved else {
                    panic!("expected transfer")
                };
                assert_eq!(unit_ids.len(), expect_ids);
                state.step(&rules);
                assert_eq!(
                    state.supply_cart.as_ref().unwrap().status,
                    CartStatus::Active {
                        control: CartControl::Red
                    }
                );
            }
        }
    }

    #[test]
    fn finishing_at_or_before_execution_cancels_the_order() {
        let rules = rules();
        assert!(
            GameState::new(
                1,
                &Rules {
                    max_ticks: 700,
                    ..rules.clone()
                }
            )
            .flank_switch
            .is_none()
        );
        assert!(
            GameState::new(
                1,
                &Rules {
                    max_ticks: 701,
                    ..rules.clone()
                }
            )
            .flank_switch
            .is_some()
        );
        for finish in [1269, 1270] {
            let mut state = GameState::new(1, &rules);
            step_to(&mut state, &rules, 1100);
            vote(&mut state, "red", Team::Red, FlankDirection::Top);
            step_to(&mut state, &rules, finish - 1);
            let unit = spawn_at(&mut state, &rules, Team::Red, UnitKind::Soldier, 500);
            state.blue_base_hp = 0;
            state.step(&rules);
            assert_eq!(flank(&state).status, FlankStatus::Cancelled);
            assert_eq!(flank(&state).red.target, None);
            assert!(
                state
                    .units
                    .iter()
                    .any(|soldier| soldier.id == unit && soldier.lane == Lane::Middle)
            );
        }
    }
}
