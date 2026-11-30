use serde::{Deserialize, Serialize};

use crate::{FIELD_WIDTH, GameState, Lane, Rules, Team};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoneBridgeRules {
    pub final_ticks: u64,
    pub zone_width: i32,
    pub min_attackers: usize,
    pub hold_ticks: u64,
    pub warning_ticks: u64,
    pub bonus_ticks: u64,
    pub bonus_percent: i32,
}

impl Default for StoneBridgeRules {
    fn default() -> Self {
        Self {
            final_ticks: 600,
            zone_width: 120,
            min_attackers: 3,
            hold_ticks: 40,
            warning_ticks: 10,
            bonus_ticks: 100,
            bonus_percent: 25,
        }
    }
}

impl StoneBridgeRules {
    pub(crate) fn validate(&self) -> Result<(), &'static str> {
        if self.final_ticks == 0
            || !(1..FIELD_WIDTH / 2).contains(&self.zone_width)
            || self.min_attackers == 0
            || self.warning_ticks == 0
            || self.warning_ticks >= self.hold_ticks
            || self.bonus_ticks == 0
            || !(1..=100).contains(&self.bonus_percent)
        {
            return Err("invalid_phase_5e_config");
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GateStatus {
    Waiting,
    Ready,
    Pressured,
    Warning,
    Breached,
    Spent,
    Closed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoneGate {
    pub owner: Team,
    pub attackers: usize,
    pub defenders: usize,
    pub pressure_ticks: u64,
    pub status: GateStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub breached_tick: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bonus_ends_tick: Option<u64>,
}

impl StoneGate {
    fn new(owner: Team) -> Self {
        Self {
            owner,
            attackers: 0,
            defenders: 0,
            pressure_ticks: 0,
            status: GateStatus::Waiting,
            breached_tick: None,
            bonus_ends_tick: None,
        }
    }

    fn advance(&mut self, tick: u64, config: &StoneBridgeRules) {
        if let Some(ends_tick) = self.bonus_ends_tick {
            if tick > ends_tick {
                self.status = GateStatus::Spent;
            }
            return;
        }

        if self.attackers < config.min_attackers || self.attackers <= self.defenders {
            self.pressure_ticks = 0;
            self.status = GateStatus::Ready;
            return;
        }

        self.pressure_ticks += 1;
        self.status = if self.pressure_ticks >= config.hold_ticks {
            self.breached_tick = Some(tick);
            self.bonus_ends_tick = Some(tick.saturating_add(config.bonus_ticks));
            GateStatus::Breached
        } else if self.pressure_ticks >= config.hold_ticks - config.warning_ticks {
            GateStatus::Warning
        } else {
            GateStatus::Pressured
        };
    }

    fn bonus_active(&self, tick: u64) -> bool {
        self.status == GateStatus::Breached
            && self
                .breached_tick
                .zip(self.bonus_ends_tick)
                .is_some_and(|(start, end)| start < tick && tick <= end)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoneBridge {
    pub opens_tick: u64,
    pub gates: [StoneGate; 2],
}

impl StoneBridge {
    pub(crate) fn new(max_ticks: u64, config: &StoneBridgeRules) -> Self {
        Self {
            opens_tick: max_ticks.saturating_sub(config.final_ticks).max(1),
            gates: [StoneGate::new(Team::Red), StoneGate::new(Team::Blue)],
        }
    }

    pub(crate) fn close(&mut self) {
        for gate in &mut self.gates {
            gate.status = if gate.breached_tick.is_some() {
                GateStatus::Spent
            } else {
                GateStatus::Closed
            };
        }
    }

    pub(crate) fn bonus_active(&self, owner: Team, tick: u64) -> bool {
        let gate = match owner {
            Team::Red => &self.gates[0],
            Team::Blue => &self.gates[1],
        };
        gate.bonus_active(tick)
    }
}

impl GameState {
    pub(crate) fn advance_stone_bridge(&mut self, rules: &Rules) {
        let Some((bridge, config)) = self.stone_bridge.as_mut().zip(rules.phase_5e.as_ref()) else {
            return;
        };
        if self.outcome.is_some() || self.tick < bridge.opens_tick {
            return;
        }

        let [red, blue] = &mut bridge.gates;
        for gate in [&mut *red, &mut *blue] {
            gate.attackers = 0;
            gate.defenders = 0;
        }

        for unit in self
            .units
            .iter()
            .filter(|unit| unit.lane == Lane::Top && unit.hp > 0)
        {
            let gate = if unit.x <= config.zone_width {
                &mut *red
            } else if unit.x >= FIELD_WIDTH - config.zone_width {
                &mut *blue
            } else {
                continue;
            };
            if unit.team == gate.owner {
                gate.defenders += 1;
            } else {
                gate.attackers += 1;
            }
        }

        red.advance(self.tick, config);
        blue.advance(self.tick, config);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::UnitKind;

    fn rules() -> Rules {
        Rules {
            base_hp: 10_000,
            wave_every_ticks: 0,
            ..Rules::default()
        }
    }

    fn gate(state: &GameState, team: Team) -> &StoneGate {
        state
            .stone_bridge
            .as_ref()
            .unwrap()
            .gates
            .iter()
            .find(|gate| gate.owner == team)
            .unwrap()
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

    #[test]
    fn starting_at_opening_tick_only_living_units_in_the_zone_count() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        state.tick = 1198;
        for (team, lane, x) in [
            (Team::Blue, Lane::Top, 124),
            (Team::Blue, Lane::Top, 125),
            (Team::Blue, Lane::Top, 126),
            (Team::Blue, Lane::Middle, 30),
            (Team::Red, Lane::Top, 877),
            (Team::Red, Lane::Top, 876),
        ] {
            spawn_at(&mut state, &rules, team, lane, UnitKind::Archer, x);
        }
        state.step(&rules);
        assert_eq!(gate(&state, Team::Red).status, GateStatus::Waiting);
        // Freeze the mirrored boundary fixture for the opening sample.
        state.units[0].x = 124;
        state.units[1].x = 125;
        state.units[2].x = 124;
        state.units[2].hp = 0;
        state.units[4].x = 876;
        state.units[5].x = 875;
        state.step(&rules);
        assert_eq!(state.tick, 1200);
        assert_eq!(gate(&state, Team::Red).attackers, 1);
        assert_eq!(gate(&state, Team::Blue).attackers, 1);
        assert_eq!(gate(&state, Team::Red).status, GateStatus::Ready);
        assert_eq!(gate(&state, Team::Blue).pressure_ticks, 0);
    }

    #[test]
    fn tie_resets_at_tick_forty_then_both_gates_can_breach_independently() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        state.tick = 1199;
        for _ in 0..3 {
            spawn_at(
                &mut state,
                &rules,
                Team::Blue,
                Lane::Top,
                UnitKind::Soldier,
                40,
            );
            spawn_at(
                &mut state,
                &rules,
                Team::Red,
                Lane::Top,
                UnitKind::Soldier,
                960,
            );
        }
        for _ in 0..29 {
            state.step(&rules);
        }
        assert_eq!(gate(&state, Team::Red).status, GateStatus::Pressured);
        state.step(&rules);
        assert_eq!(gate(&state, Team::Red).status, GateStatus::Warning);
        for _ in 0..9 {
            state.step(&rules);
        }
        assert_eq!(gate(&state, Team::Red).pressure_ticks, 39);
        for _ in 0..3 {
            spawn_at(
                &mut state,
                &rules,
                Team::Red,
                Lane::Top,
                UnitKind::Soldier,
                60,
            );
        }
        state.step(&rules);
        assert_eq!(gate(&state, Team::Red).status, GateStatus::Ready);
        assert_eq!(gate(&state, Team::Red).pressure_ticks, 0);
        assert_eq!(gate(&state, Team::Blue).breached_tick, Some(1239));

        state
            .units
            .retain(|unit| unit.team == Team::Blue || unit.x > 900);
        for _ in 0..39 {
            state.step(&rules);
        }
        assert_eq!(gate(&state, Team::Red).pressure_ticks, 39);
        state.step(&rules);
        assert_eq!(gate(&state, Team::Red).breached_tick, Some(1279));
        assert_eq!(gate(&state, Team::Blue).breached_tick, Some(1239));
        assert_eq!(gate(&state, Team::Red).bonus_ends_tick, Some(1379));
    }

    #[test]
    fn damage_bonus_is_per_hit_per_gate_and_only_for_the_next_hundred_ticks() {
        let rules = rules();
        let mut state = GameState::new(1, &rules);
        state.tick = 1199;
        for (lane, kind) in [
            (Lane::Top, UnitKind::Soldier),
            (Lane::Top, UnitKind::Soldier),
            (Lane::Top, UnitKind::Archer),
            (Lane::Middle, UnitKind::Soldier),
            (Lane::Bottom, UnitKind::Tank),
        ] {
            spawn_at(&mut state, &rules, Team::Red, lane, kind, 960);
        }
        for _ in 0..3 {
            spawn_at(
                &mut state,
                &rules,
                Team::Blue,
                Lane::Top,
                UnitKind::Soldier,
                40,
            );
        }
        for (tick, red_damage, blue_damage) in [
            (1239, 36, 55),
            (1240, 45, 63),
            (1339, 45, 63),
            (1340, 36, 55),
        ] {
            while state.tick < tick - 1 {
                state.step(&rules);
            }
            for unit in &mut state.units {
                unit.cooldown = 0;
            }
            let before = (state.red_base_hp, state.blue_base_hp);
            state.step(&rules);
            assert_eq!(
                (before.0 - state.red_base_hp, before.1 - state.blue_base_hp),
                (red_damage, blue_damage),
                "tick {tick}"
            );
        }
        assert!(
            state
                .stone_bridge
                .as_ref()
                .unwrap()
                .gates
                .iter()
                .all(|gate| {
                    gate.status == GateStatus::Spent && gate.breached_tick == Some(1239)
                })
        );
        for _ in 0..45 {
            state.step(&rules);
        }
        assert_eq!(gate(&state, Team::Red).breached_tick, Some(1239));
        assert_eq!(
            gate(&GameState::new(2, &rules), Team::Red),
            &StoneGate::new(Team::Red)
        );
    }

    #[test]
    fn finishing_on_the_last_pressure_tick_does_not_breach() {
        let rules = Rules {
            max_ticks: 40,
            ..rules()
        };
        let mut state = GameState::new(1, &rules);
        for _ in 0..3 {
            spawn_at(
                &mut state,
                &rules,
                Team::Red,
                Lane::Top,
                UnitKind::Soldier,
                960,
            );
        }
        assert_eq!(state.stone_bridge.as_ref().unwrap().opens_tick, 1);
        for _ in 0..39 {
            state.step(&rules);
        }
        assert_eq!(gate(&state, Team::Blue).pressure_ticks, 39);
        state.step(&rules);
        assert!(state.is_finished());
        assert_eq!(gate(&state, Team::Blue).status, GateStatus::Closed);
        assert_eq!(gate(&state, Team::Blue).breached_tick, None);
    }

    #[test]
    fn a_saved_v5_match_keeps_its_cart_and_has_no_gate() {
        let v5 = Rules {
            version: 5,
            phase_5e: None,
            phase_5f: None,
            ..rules()
        };
        assert_eq!(v5.validate(), Ok(()));
        let state = GameState::new(1, &v5);
        assert!(state.supply_cart.is_some());
        assert!(state.stone_bridge.is_none());
        let missing = Rules { version: 6, ..v5 };
        assert_eq!(missing.validate(), Err("invalid_phase_5e_config"));
    }
}
