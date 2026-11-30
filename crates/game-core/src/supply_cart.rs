use std::cmp::Ordering;

use serde::{Deserialize, Serialize};

use crate::{FIELD_WIDTH, GameState, Lane, Rules, Team, UnitKind};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SupplyCartRules {
    pub spawn_tick: u64,
    pub expires_tick: u64,
    pub spawn_x: i32,
    pub red_goal_x: i32,
    pub blue_goal_x: i32,
    pub radius: u32,
    pub speed: i32,
}

impl Default for SupplyCartRules {
    fn default() -> Self {
        Self {
            spawn_tick: 600,
            expires_tick: 1100,
            spawn_x: 500,
            red_goal_x: 375,
            blue_goal_x: 625,
            radius: 130,
            speed: 5,
        }
    }
}

impl SupplyCartRules {
    pub(crate) fn validate(&self) -> Result<(), &'static str> {
        if self.spawn_tick == 0
            || self.expires_tick <= self.spawn_tick.saturating_add(1)
            || !(0 <= self.red_goal_x
                && self.red_goal_x < self.spawn_x
                && self.spawn_x < self.blue_goal_x
                && self.blue_goal_x <= FIELD_WIDTH)
            || !(1..=FIELD_WIDTH as u32).contains(&self.radius)
            || !(1..=FIELD_WIDTH).contains(&self.speed)
        {
            return Err("invalid_phase_5d_config");
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CartControl {
    Idle,
    Contested,
    Red,
    Blue,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CartStatus {
    Waiting,
    Active {
        control: CartControl,
    },
    Delivered {
        team: Team,
        tick: u64,
        spawned: usize,
    },
    Expired {
        tick: u64,
    },
    Closed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SupplyCart {
    pub x: i32,
    pub red_units: usize,
    pub blue_units: usize,
    #[serde(flatten)]
    pub status: CartStatus,
}

impl SupplyCart {
    pub(crate) fn new(x: i32) -> Self {
        Self {
            x,
            red_units: 0,
            blue_units: 0,
            status: CartStatus::Waiting,
        }
    }

    pub(crate) fn close(&mut self) {
        if matches!(self.status, CartStatus::Waiting | CartStatus::Active { .. }) {
            self.status = CartStatus::Closed;
        }
    }
}

impl GameState {
    pub(crate) fn advance_supply_cart(&mut self, rules: &Rules) -> Option<Team> {
        let (Some(config), Some(cart)) = (rules.phase_5d.as_ref(), self.supply_cart.as_mut())
        else {
            return None;
        };
        match cart.status {
            CartStatus::Waiting if self.tick == config.spawn_tick => {
                cart.status = CartStatus::Active {
                    control: CartControl::Idle,
                };
                return None;
            }
            CartStatus::Active { .. } if self.tick >= config.expires_tick => {
                cart.status = CartStatus::Expired { tick: self.tick };
                return None;
            }
            CartStatus::Active { .. } => {}
            _ => return None,
        }

        cart.red_units = 0;
        cart.blue_units = 0;
        for unit in self.units.iter().filter(|unit| {
            unit.hp > 0 && unit.lane == Lane::Bottom && unit.x.abs_diff(cart.x) <= config.radius
        }) {
            match unit.team {
                Team::Red => cart.red_units += 1,
                Team::Blue => cart.blue_units += 1,
            }
        }
        let control = match cart.red_units.cmp(&cart.blue_units) {
            Ordering::Greater => CartControl::Red,
            Ordering::Less => CartControl::Blue,
            Ordering::Equal if cart.red_units > 0 => CartControl::Contested,
            Ordering::Equal => CartControl::Idle,
        };
        cart.status = CartStatus::Active { control };
        match control {
            CartControl::Red => {
                cart.x = (cart.x - config.speed).max(config.red_goal_x);
                (cart.x == config.red_goal_x).then_some(Team::Red)
            }
            CartControl::Blue => {
                cart.x = (cart.x + config.speed).min(config.blue_goal_x);
                (cart.x == config.blue_goal_x).then_some(Team::Blue)
            }
            CartControl::Idle | CartControl::Contested => None,
        }
    }

    pub(crate) fn deliver_supply_cart(&mut self, rules: &Rules, team: Team) {
        let spawned = [UnitKind::Tank, UnitKind::Soldier, UnitKind::Soldier]
            .into_iter()
            .filter(|&kind| self.spawn(team, Lane::Bottom, kind, rules))
            .count();
        let cart = self
            .supply_cart
            .as_mut()
            .expect("delivery requires an active cart");
        cart.status = CartStatus::Delivered {
            team,
            tick: self.tick,
            spawned,
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Phase5aRules, reinforcements::Flag};

    fn rules() -> Rules {
        Rules {
            wave_every_ticks: 0,
            ..Rules::default()
        }
    }

    fn spawn_at(
        state: &mut GameState,
        rules: &Rules,
        team: Team,
        lane: Lane,
        kind: UnitKind,
        x: i32,
    ) {
        assert!(state.spawn(team, lane, kind, rules));
        state.units.last_mut().unwrap().x = x;
    }

    fn cart(state: &GameState) -> &SupplyCart {
        state.supply_cart.as_ref().unwrap()
    }

    fn step_to_spawn(state: &mut GameState, rules: &Rules) {
        state.tick = rules.phase_5d.as_ref().unwrap().spawn_tick - 1;
        assert_eq!(cart(state).status, CartStatus::Waiting);
        state.step(rules);
        assert_eq!(cart(state).x, 500);
        assert_eq!(
            cart(state).status,
            CartStatus::Active {
                control: CartControl::Idle
            }
        );
    }

    #[test]
    fn counts_living_units_in_range_once_and_changes_direction() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        step_to_spawn(&mut state, &rules);
        state.tick += 1;
        spawn_at(
            &mut state,
            &rules,
            Team::Red,
            Lane::Bottom,
            UnitKind::GiantGuard,
            370,
        );
        spawn_at(
            &mut state,
            &rules,
            Team::Red,
            Lane::Bottom,
            UnitKind::Soldier,
            631,
        );
        spawn_at(
            &mut state,
            &rules,
            Team::Red,
            Lane::Middle,
            UnitKind::Soldier,
            500,
        );
        spawn_at(
            &mut state,
            &rules,
            Team::Blue,
            Lane::Bottom,
            UnitKind::Soldier,
            500,
        );
        state.units[3].hp = 0;
        assert_eq!(state.advance_supply_cart(&rules), None);
        assert_eq!(
            (
                cart(&state).x,
                cart(&state).red_units,
                cart(&state).blue_units
            ),
            (495, 1, 0)
        );

        state.tick += 1;
        state.units[3].hp = 100;
        assert_eq!(state.advance_supply_cart(&rules), None);
        assert_eq!(
            cart(&state).status,
            CartStatus::Active {
                control: CartControl::Contested
            }
        );
        assert_eq!(cart(&state).x, 495);

        state.tick += 1;
        state.units[0].x = 100;
        state.units[3].x = 900;
        assert_eq!(state.advance_supply_cart(&rules), None);
        assert_eq!(
            cart(&state).status,
            CartStatus::Active {
                control: CartControl::Idle
            }
        );
        assert_eq!(cart(&state).x, 495);

        state.tick += 1;
        state.units[3].x = 500;
        assert_eq!(state.advance_supply_cart(&rules), None);
        assert_eq!(
            cart(&state).status,
            CartStatus::Active {
                control: CartControl::Blue
            }
        );
        assert_eq!(cart(&state).x, 500);
    }

    #[test]
    fn both_sides_deliver_once_and_fill_only_available_slots() {
        for team in [Team::Red, Team::Blue] {
            for slots in 0..=3 {
                let rules = Rules {
                    max_units_per_team: 1 + slots,
                    ..rules()
                };
                let mut state = GameState::new(1, &rules);
                step_to_spawn(&mut state, &rules);
                let goal = if team == Team::Red { 375 } else { 625 };
                let direction = if team == Team::Red { -1 } else { 1 };
                let home = if team == Team::Red { 30 } else { 970 };
                state.supply_cart.as_mut().unwrap().x = goal - direction * 4;
                spawn_at(
                    &mut state,
                    &rules,
                    team,
                    Lane::Bottom,
                    UnitKind::Soldier,
                    goal,
                );
                state.step(&rules);
                assert_eq!(cart(&state).x, goal);
                assert_eq!(
                    cart(&state).status,
                    CartStatus::Delivered {
                        team,
                        tick: 601,
                        spawned: slots
                    }
                );
                let troops = &state.units[1..];
                let expected = [UnitKind::Tank, UnitKind::Soldier, UnitKind::Soldier];
                assert_eq!(troops.len(), slots);
                for (unit, kind) in troops.iter().zip(expected) {
                    assert_eq!(
                        (unit.team, unit.lane, unit.kind, unit.x),
                        (team, Lane::Bottom, kind, home)
                    );
                }
                state.step(&rules);
                assert_eq!(state.units.len(), 1 + slots);
                assert_eq!(
                    cart(&state).status,
                    CartStatus::Delivered {
                        team,
                        tick: 601,
                        spawned: slots
                    }
                );
            }
        }
    }

    #[test]
    fn default_cart_reaches_the_goal_after_twenty_five_controlled_ticks() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        step_to_spawn(&mut state, &rules);
        spawn_at(
            &mut state,
            &rules,
            Team::Red,
            Lane::Bottom,
            UnitKind::Tank,
            430,
        );

        for _ in 0..24 {
            state.step(&rules);
        }
        assert_eq!(cart(&state).x, 380);
        assert_eq!(
            cart(&state).status,
            CartStatus::Active {
                control: CartControl::Red
            }
        );
        state.step(&rules);
        assert_eq!(cart(&state).x, 375);
        assert_eq!(
            cart(&state).status,
            CartStatus::Delivered {
                team: Team::Red,
                tick: 625,
                spawned: 3
            }
        );
    }

    #[test]
    fn orders_flag_then_cart_then_vote() {
        let rules = Rules {
            max_units_per_team: 6,
            phase_5a: Some(Phase5aRules {
                first_vote_tick: 1,
                vote_duration_ticks: 2,
                flag_open_tick: 3,
                flag_hold_ticks: 1,
                ..Phase5aRules::default()
            }),
            phase_5d: Some(SupplyCartRules {
                spawn_tick: 1,
                red_goal_x: 490,
                ..SupplyCartRules::default()
            }),
            ..rules()
        };
        let mut state = GameState::new(1, &rules);
        spawn_at(
            &mut state,
            &rules,
            Team::Red,
            Lane::Middle,
            UnitKind::Soldier,
            500,
        );
        spawn_at(
            &mut state,
            &rules,
            Team::Red,
            Lane::Bottom,
            UnitKind::Tank,
            500,
        );
        state.step(&rules);
        state
            .record_vote("red".into(), Team::Red, Lane::Bottom)
            .unwrap();
        state.step(&rules);
        state.step(&rules);
        let phase = state.reinforcements.as_ref().unwrap();
        assert!(matches!(phase.flag, Flag::Captured { spawned: 3, .. }));
        assert_eq!(
            cart(&state).status,
            CartStatus::Delivered {
                team: Team::Red,
                tick: 3,
                spawned: 1
            }
        );
        assert_eq!(
            phase
                .last_vote
                .as_ref()
                .unwrap()
                .red
                .as_ref()
                .unwrap()
                .spawned,
            0
        );
        assert_eq!(state.units[5].kind, UnitKind::Tank);
    }

    #[test]
    fn expiry_or_outcome_closes_before_reward() {
        for (tick, max_ticks, expect_delivery) in
            [(1099, 1800, true), (1100, 1800, false), (1099, 1099, false)]
        {
            let rules = Rules {
                max_ticks,
                ..rules()
            };
            let mut state = GameState::new(1, &rules);
            step_to_spawn(&mut state, &rules);
            state.tick = tick - 1;
            state.supply_cart.as_mut().unwrap().x = 380;
            spawn_at(
                &mut state,
                &rules,
                Team::Red,
                Lane::Bottom,
                UnitKind::Tank,
                380,
            );
            state.step(&rules);
            let expected = if expect_delivery {
                CartStatus::Delivered {
                    team: Team::Red,
                    tick,
                    spawned: 3,
                }
            } else if max_ticks == tick {
                CartStatus::Closed
            } else {
                CartStatus::Expired { tick }
            };
            assert_eq!(cart(&state).status, expected);
            assert_eq!(state.units.len(), if expect_delivery { 4 } else { 1 });
        }
    }

    #[test]
    fn matches_too_short_for_cart_skip_it_and_new_match_resets() {
        let short = Rules {
            max_ticks: 600,
            ..rules()
        };
        assert!(GameState::new(1, &short).supply_cart.is_none());
        let pending = GameState::new(2, &rules());
        assert_eq!(cart(&pending), &SupplyCart::new(500));
        let legacy = Rules {
            version: 4,
            phase_5d: None,
            phase_5e: None,
            phase_5f: None,
            ..rules()
        };
        assert!(legacy.validate().is_ok());
        assert!(GameState::new(3, &legacy).supply_cart.is_none());
    }
}
