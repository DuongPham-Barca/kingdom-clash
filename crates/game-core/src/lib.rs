//! Deterministic, network-independent match simulation.

use serde::{Deserialize, Serialize};

mod flank_switch;
mod giants;
mod reinforcements;
mod stone_bridge;
mod supply_cart;

pub use flank_switch::{FlankDirection, FlankRules, FlankSwitch};
pub use giants::{GiantBlock, GiantRules, SkillImpact};
pub use reinforcements::{Phase5aRules, Reinforcements, VoteError};
pub use stone_bridge::{GateStatus, StoneBridge, StoneBridgeRules, StoneGate};
pub use supply_cart::{CartControl, CartStatus, SupplyCart, SupplyCartRules};

pub const FIELD_WIDTH: i32 = 1000;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Team {
    Red,
    Blue,
}

impl Team {
    pub fn opponent(self) -> Self {
        match self {
            Self::Red => Self::Blue,
            Self::Blue => Self::Red,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    Top,
    Middle,
    Bottom,
}

impl Lane {
    pub const ALL: [Self; 3] = [Self::Top, Self::Middle, Self::Bottom];
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UnitKind {
    Soldier,
    Archer,
    Tank,
    Hero,
    GiantGuard,
    GiantWarlord,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Red,
    Blue,
    Draw,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Unit {
    pub id: u64,
    pub team: Team,
    pub lane: Lane,
    pub kind: UnitKind,
    pub hp: i32,
    pub x: i32,
    pub cooldown: u32,
    pub ability_cooldown: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub giant: Option<giants::GiantState>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Rules {
    #[serde(default = "legacy_rules_version")]
    pub version: u16,
    pub base_hp: i32,
    pub max_ticks: u64,
    pub wave_every_ticks: u64,
    pub max_units_per_team: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_5a: Option<Phase5aRules>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_5b: Option<GiantRules>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_5d: Option<SupplyCartRules>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_5e: Option<StoneBridgeRules>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_5f: Option<FlankRules>,
}

impl Default for Rules {
    fn default() -> Self {
        Self {
            version: 7,
            base_hp: 1000,
            max_ticks: 1800,
            wave_every_ticks: 80,
            max_units_per_team: 150,
            phase_5a: Some(Phase5aRules::default()),
            phase_5b: Some(GiantRules::default()),
            phase_5d: Some(SupplyCartRules::default()),
            phase_5e: Some(StoneBridgeRules::default()),
            phase_5f: Some(FlankRules::default()),
        }
    }
}

const fn legacy_rules_version() -> u16 {
    1
}

impl Rules {
    pub fn has_series(&self) -> bool {
        matches!(self.version, 4..=7)
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        if !(1..=7).contains(&self.version) {
            return Err("unsupported_rules_version");
        }
        match (self.version, &self.phase_5a) {
            (1, None) => {}
            (2..=7, Some(config)) => config.validate()?,
            _ => return Err("invalid_phase_5a_config"),
        }
        match (self.version, &self.phase_5b) {
            (1 | 2, None) => {}
            (3..=7, Some(config)) => config.validate()?,
            _ => return Err("invalid_phase_5b_config"),
        }
        match (self.version, &self.phase_5d) {
            (1..=4, None) => {}
            (5..=7, Some(config)) => config.validate()?,
            _ => return Err("invalid_phase_5d_config"),
        }
        match (self.version, &self.phase_5e) {
            (1..=5, None) => {}
            (6..=7, Some(config)) => config.validate()?,
            _ => return Err("invalid_phase_5e_config"),
        }
        match (self.version, &self.phase_5f) {
            (1..=6, None) => {}
            (7, Some(config)) => config.validate()?,
            _ => return Err("invalid_phase_5f_config"),
        }
        if self.base_hp <= 0 {
            return Err("base_hp_must_be_positive");
        }
        if self.max_ticks == 0 {
            return Err("max_ticks_must_be_positive");
        }
        if self.max_units_per_team == 0 {
            return Err("max_units_per_team_must_be_positive");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum Command {
    Spawn {
        team: Team,
        lane: Lane,
        kind: UnitKind,
        count: u8,
    },
    SummonGiant {
        team: Team,
        kind: UnitKind,
    },
    HealBase {
        team: Team,
        amount: i32,
    },
    Strike {
        team: Team,
        lane: Lane,
        damage: i32,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GameState {
    pub tick: u64,
    pub round: u64,
    pub red_base_hp: i32,
    pub blue_base_hp: i32,
    pub units: Vec<Unit>,
    pub outcome: Option<Outcome>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reinforcements: Option<Reinforcements>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub giant_impacts: Vec<SkillImpact>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supply_cart: Option<SupplyCart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stone_bridge: Option<StoneBridge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flank_switch: Option<FlankSwitch>,
    #[serde(skip_serializing)]
    next_unit_id: u64,
}

impl GameState {
    pub fn new(round: u64, rules: &Rules) -> Self {
        Self {
            tick: 0,
            round,
            red_base_hp: rules.base_hp,
            blue_base_hp: rules.base_hp,
            units: Vec::new(),
            outcome: None,
            reinforcements: rules.phase_5a.as_ref().map(|_| Reinforcements::default()),
            giant_impacts: Vec::new(),
            supply_cart: rules
                .phase_5d
                .as_ref()
                .filter(|config| rules.max_ticks > config.spawn_tick)
                .map(|config| SupplyCart::new(config.spawn_x)),
            stone_bridge: rules
                .phase_5e
                .as_ref()
                .map(|config| StoneBridge::new(rules.max_ticks, config)),
            flank_switch: rules
                .phase_5f
                .as_ref()
                .and_then(|config| FlankSwitch::new(rules.max_ticks, config)),
            next_unit_id: 1,
        }
    }

    pub fn is_finished(&self) -> bool {
        self.outcome.is_some()
    }

    /// Reports whether any command changed HP or successfully spawned a unit.
    pub fn apply(&mut self, rules: &Rules, commands: &[Command]) -> bool {
        if self.is_finished() {
            return false;
        }
        let mut effective = false;
        for command in commands {
            match *command {
                Command::Spawn {
                    team,
                    lane,
                    kind,
                    count,
                } if kind.giant_lane().is_none() => {
                    for _ in 0..count.min(20) {
                        effective |= self.spawn(team, lane, kind, rules);
                    }
                }
                Command::SummonGiant { team, kind }
                    if rules.phase_5b.is_some() && self.check_giant_slot(team, rules).is_ok() =>
                {
                    if let Some(lane) = kind.giant_lane() {
                        effective |= self.spawn(team, lane, kind, rules);
                    }
                }
                Command::HealBase { team, amount } if amount > 0 => {
                    let hp = self.base_hp_mut(team);
                    let healed = hp.saturating_add(amount.min(300)).min(rules.base_hp);
                    effective |= healed > *hp;
                    *hp = healed;
                }
                Command::Strike { team, lane, damage } if damage > 0 => {
                    let target = team.opponent();
                    for unit in &mut self.units {
                        if unit.team == target && unit.lane == lane && unit.hp > 0 {
                            effective = true;
                            unit.hp = unit.hp.saturating_sub(damage.min(100));
                        }
                    }
                }
                _ => {}
            }
        }
        self.units.retain(|unit| unit.hp > 0);
        self.finish_if_needed(rules);
        effective
    }

    pub fn step(&mut self, rules: &Rules) {
        if self.is_finished() {
            return;
        }
        self.tick += 1;
        self.units.retain(|unit| {
            unit.giant
                .as_ref()
                .is_none_or(|giant| self.tick < giant.expires_tick)
        });
        self.giant_impacts
            .retain(|impact| self.tick - impact.tick < 10);
        if rules.wave_every_ticks > 0 && self.tick % rules.wave_every_ticks == 1 {
            for lane in Lane::ALL {
                self.spawn(Team::Red, lane, UnitKind::Soldier, rules);
                self.spawn(Team::Blue, lane, UnitKind::Soldier, rules);
            }
        }
        let positions: Vec<(u64, Team, Lane, i32, i32)> = self
            .units
            .iter()
            .map(|u| (u.id, u.team, u.lane, u.x, u.hp))
            .collect();
        let mut combat = giants::CombatEffects::default();
        let mut base_hits: Vec<(Team, i32)> = Vec::new();

        let stone_bridge = self.stone_bridge.as_ref().zip(rules.phase_5e.as_ref());
        for unit in &mut self.units {
            unit.cooldown = unit.cooldown.saturating_sub(1);
            unit.ability_cooldown = unit.ability_cooldown.saturating_sub(1);
            let stats = match rules
                .phase_5b
                .as_ref()
                .and_then(|config| config.profile(unit.kind))
            {
                Some(profile) => {
                    if giants::resolve_skill(unit, profile, &positions, self.tick, &mut combat) {
                        continue;
                    }
                    profile.stats()
                }
                None => Stats::for_regular_unit(unit.kind),
            };
            let target = positions
                .iter()
                .filter(|(_, team, lane, _, hp)| {
                    *team != unit.team && *lane == unit.lane && *hp > 0
                })
                .min_by_key(|(id, _, _, x, _)| ((x - unit.x).abs(), *id));

            if let Some((target_id, _, _, target_x, _)) = target
                && (target_x - unit.x).abs() <= stats.range
            {
                if unit.cooldown == 0 {
                    combat.hits.push((*target_id, stats.damage));
                    unit.cooldown = stats.attack_every;
                    if unit.kind == UnitKind::Hero && unit.ability_cooldown == 0 {
                        for (id, team, lane, x, hp) in &positions {
                            if *team != unit.team
                                && *lane == unit.lane
                                && *hp > 0
                                && (x - unit.x).abs() <= 100
                                && *id != *target_id
                            {
                                combat.hits.push((*id, 15));
                            }
                        }
                        unit.ability_cooldown = 50;
                    }
                }
                continue;
            }

            let at_base = match unit.team {
                Team::Red => unit.x >= FIELD_WIDTH - 40,
                Team::Blue => unit.x <= 40,
            };
            if at_base {
                if unit.cooldown == 0 {
                    let target = unit.team.opponent();
                    let mut damage = stats.damage;
                    if unit.lane == Lane::Top
                        && let Some((bridge, config)) = stone_bridge
                        && bridge.bonus_active(target, self.tick)
                    {
                        let bonus =
                            (i64::from(damage) * i64::from(config.bonus_percent) / 100) as i32;
                        damage = damage.saturating_add(bonus);
                    }
                    base_hits.push((target, damage));
                    unit.cooldown = stats.attack_every;
                }
            } else {
                let direction = if unit.team == Team::Red { 1 } else { -1 };
                unit.x = (unit.x + direction * stats.speed).clamp(0, FIELD_WIDTH);
            }
        }

        for (target_id, damage) in combat.hits {
            if let Some(unit) = self.units.iter_mut().find(|u| u.id == target_id) {
                unit.hp = unit.hp.saturating_sub(damage);
            }
        }
        for (target_id, distance) in combat.pushes {
            if let Some(unit) = self
                .units
                .iter_mut()
                .find(|u| u.id == target_id && u.hp > 0)
            {
                unit.x = unit.x.saturating_add(distance).clamp(0, FIELD_WIDTH);
            }
        }
        self.giant_impacts.extend(combat.impacts);
        for (team, damage) in base_hits {
            let hp = self.base_hp_mut(team);
            *hp = hp.saturating_sub(damage).max(0);
        }
        self.units.retain(|u| u.hp > 0);
        self.finish_if_needed(rules);
        self.advance_stone_bridge(rules);
        self.advance_objectives(rules);
        self.advance_flank_switch(rules);
    }

    fn spawn(&mut self, team: Team, lane: Lane, kind: UnitKind, rules: &Rules) -> bool {
        if self.units.iter().filter(|u| u.team == team).count() >= rules.max_units_per_team {
            return false;
        }
        let giant = rules.phase_5b.as_ref().and_then(|config| {
            config.profile(kind).map(|profile| {
                (
                    profile.hp,
                    giants::GiantState::new(
                        profile.hp,
                        self.tick.saturating_add(config.lifetime_ticks),
                    ),
                )
            })
        });
        let (hp, giant) = match giant {
            Some((hp, state)) => (hp, Some(state)),
            None if kind.giant_lane().is_none() => (Stats::for_regular_unit(kind).hp, None),
            None => return false,
        };
        self.units.push(Unit {
            id: self.next_unit_id,
            team,
            lane,
            kind,
            hp,
            x: if team == Team::Red {
                30
            } else {
                FIELD_WIDTH - 30
            },
            cooldown: 0,
            ability_cooldown: 0,
            giant,
        });
        self.next_unit_id += 1;
        true
    }

    fn base_hp_mut(&mut self, team: Team) -> &mut i32 {
        match team {
            Team::Red => &mut self.red_base_hp,
            Team::Blue => &mut self.blue_base_hp,
        }
    }

    fn finish_if_needed(&mut self, rules: &Rules) {
        if self.red_base_hp <= 0 || self.blue_base_hp <= 0 || self.tick >= rules.max_ticks {
            self.units.retain(|unit| unit.giant.is_none());
            self.giant_impacts.clear();
            if let Some(cart) = self.supply_cart.as_mut() {
                cart.close();
            }
            if let Some(bridge) = self.stone_bridge.as_mut() {
                bridge.close();
            }
            if let Some(flank) = self.flank_switch.as_mut() {
                flank.cancel();
            }
            self.outcome = Some(match self.red_base_hp.cmp(&self.blue_base_hp) {
                std::cmp::Ordering::Greater => Outcome::Red,
                std::cmp::Ordering::Less => Outcome::Blue,
                std::cmp::Ordering::Equal => Outcome::Draw,
            });
        }
    }
}

struct Stats {
    hp: i32,
    damage: i32,
    speed: i32,
    range: i32,
    attack_every: u32,
}

impl Stats {
    fn for_regular_unit(kind: UnitKind) -> Self {
        match kind {
            UnitKind::Soldier => Self {
                hp: 100,
                damage: 12,
                speed: 5,
                range: 26,
                attack_every: 10,
            },
            UnitKind::Archer => Self {
                hp: 65,
                damage: 9,
                speed: 4,
                range: 110,
                attack_every: 12,
            },
            UnitKind::Tank => Self {
                hp: 280,
                damage: 10,
                speed: 2,
                range: 28,
                attack_every: 14,
            },
            UnitKind::Hero => Self {
                hp: 350,
                damage: 24,
                speed: 5,
                range: 48,
                attack_every: 9,
            },
            UnitKind::GiantGuard | UnitKind::GiantWarlord => {
                unreachable!("giants use saved match profiles")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_commands_produce_same_state() {
        let rules = Rules::default();
        let run = || {
            let mut state = GameState::new(1, &rules);
            state.apply(
                &rules,
                &[Command::Spawn {
                    team: Team::Red,
                    lane: Lane::Top,
                    kind: UnitKind::Hero,
                    count: 1,
                }],
            );
            for _ in 0..250 {
                state.step(&rules);
            }
            state
        };
        assert_eq!(run(), run());
    }

    #[test]
    fn combat_respects_lanes_and_nonnegative_hp() {
        let rules = Rules {
            wave_every_ticks: 0,
            ..Rules::default()
        };
        let mut state = GameState::new(1, &rules);
        state.apply(
            &rules,
            &[
                Command::Spawn {
                    team: Team::Red,
                    lane: Lane::Top,
                    kind: UnitKind::Soldier,
                    count: 1,
                },
                Command::Spawn {
                    team: Team::Blue,
                    lane: Lane::Bottom,
                    kind: UnitKind::Soldier,
                    count: 1,
                },
            ],
        );
        for _ in 0..200 {
            state.step(&rules);
        }
        assert!(state.units.iter().all(|u| u.hp > 0));
        assert!(state.red_base_hp >= 0 && state.blue_base_hp >= 0);
        assert_eq!(state.units.len(), 2);
    }

    #[test]
    fn match_finishes_at_time_limit() {
        let rules = Rules {
            max_ticks: 3,
            wave_every_ticks: 0,
            ..Rules::default()
        };
        let mut state = GameState::new(1, &rules);
        for _ in 0..3 {
            state.step(&rules);
        }
        assert_eq!(state.outcome, Some(Outcome::Draw));
        state.step(&rules);
        assert_eq!(state.tick, 3);
    }

    #[test]
    fn unit_cap_is_enforced() {
        let rules = Rules {
            max_units_per_team: 2,
            ..Rules::default()
        };
        let mut state = GameState::new(1, &rules);
        state.apply(
            &rules,
            &[Command::Spawn {
                team: Team::Red,
                lane: Lane::Top,
                kind: UnitKind::Tank,
                count: 20,
            }],
        );
        assert_eq!(state.units.len(), 2);
    }

    #[test]
    fn base_damage_stops_at_zero_and_finishes_match() {
        let rules = Rules {
            base_hp: 5,
            wave_every_ticks: 0,
            ..Rules::default()
        };
        let mut state = GameState::new(1, &rules);
        state.apply(
            &rules,
            &[Command::Spawn {
                team: Team::Red,
                lane: Lane::Top,
                kind: UnitKind::Hero,
                count: 1,
            }],
        );
        state.units[0].x = FIELD_WIDTH - 40;
        state.step(&rules);
        assert_eq!(state.blue_base_hp, 0);
        assert_eq!(state.outcome, Some(Outcome::Red));
    }

    #[test]
    fn gift_effect_requires_real_healing_damage_or_spawn() {
        let rules = Rules {
            max_units_per_team: 1,
            ..Rules::default()
        };
        let mut state = GameState::new(1, &rules);
        let heal = Command::HealBase {
            team: Team::Red,
            amount: 80,
        };
        let strike = Command::Strike {
            team: Team::Blue,
            lane: Lane::Middle,
            damage: 20,
        };
        let spawn = Command::Spawn {
            team: Team::Red,
            lane: Lane::Middle,
            kind: UnitKind::Soldier,
            count: 1,
        };

        assert!(!state.apply(&rules, std::slice::from_ref(&heal)));
        assert!(!state.apply(&rules, std::slice::from_ref(&strike)));
        assert!(state.apply(&rules, std::slice::from_ref(&spawn)));
        assert!(!state.apply(&rules, &[spawn]));
        assert!(state.apply(&rules, &[strike]));

        state.red_base_hp -= 1;
        assert!(state.apply(&rules, &[heal]));
        assert_eq!(state.red_base_hp, rules.base_hp);
    }

    #[test]
    fn rules_version_and_limits_are_validated() {
        let mut rules = Rules::default();
        assert!(rules.validate().is_ok());
        rules.version = 8;
        assert_eq!(rules.validate(), Err("unsupported_rules_version"));
        rules.version = 1;
        rules.phase_5a = None;
        rules.phase_5b = None;
        rules.phase_5d = None;
        rules.phase_5e = None;
        rules.phase_5f = None;
        rules.max_ticks = 0;
        assert_eq!(rules.validate(), Err("max_ticks_must_be_positive"));
    }
}
