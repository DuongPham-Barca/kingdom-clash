use serde::{Deserialize, Serialize};

use crate::{FIELD_WIDTH, GameState, Lane, Rules, Stats, Team, Unit, UnitKind};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GiantRules {
    pub lifetime_ticks: u64,
    pub guard: GiantProfile,
    pub warlord: GiantProfile,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GiantProfile {
    pub hp: i32,
    pub speed: i32,
    pub damage: i32,
    pub range: i32,
    pub attack_every: u32,
    pub windup_ticks: u64,
    pub cooldown_ticks: u32,
    pub skill_damage: i32,
    pub skill_range: i32,
    pub max_targets: usize,
    pub push: i32,
}

impl Default for GiantRules {
    fn default() -> Self {
        Self {
            lifetime_ticks: 400,
            guard: GiantProfile {
                hp: 560,
                speed: 3,
                damage: 22,
                range: 40,
                attack_every: 14,
                windup_ticks: 6,
                cooldown_ticks: 55,
                skill_damage: 55,
                skill_range: 105,
                max_targets: 2,
                push: 30,
            },
            warlord: GiantProfile {
                hp: 720,
                speed: 4,
                damage: 30,
                range: 48,
                attack_every: 12,
                windup_ticks: 9,
                cooldown_ticks: 70,
                skill_damage: 70,
                skill_range: 80,
                max_targets: 4,
                push: 0,
            },
        }
    }
}

impl GiantRules {
    pub(crate) fn validate(&self) -> Result<(), &'static str> {
        if self.lifetime_ticks == 0 || self.warlord.push != 0 {
            return Err("invalid_phase_5b_config");
        }
        for profile in [&self.guard, &self.warlord] {
            if profile.hp <= 0
                || !(1..=FIELD_WIDTH).contains(&profile.speed)
                || profile.damage <= 0
                || !(1..=FIELD_WIDTH).contains(&profile.range)
                || profile.attack_every == 0
                || profile.windup_ticks == 0
                || profile.cooldown_ticks == 0
                || profile.skill_damage <= 0
                || !(1..=FIELD_WIDTH).contains(&profile.skill_range)
                || !(1..=4).contains(&profile.max_targets)
                || !(0..=FIELD_WIDTH).contains(&profile.push)
            {
                return Err("invalid_phase_5b_config");
            }
        }
        Ok(())
    }

    pub(crate) fn profile(&self, kind: UnitKind) -> Option<&GiantProfile> {
        match kind {
            UnitKind::GiantGuard => Some(&self.guard),
            UnitKind::GiantWarlord => Some(&self.warlord),
            _ => None,
        }
    }
}

impl GiantProfile {
    pub(crate) fn stats(&self) -> Stats {
        Stats {
            hp: self.hp,
            damage: self.damage,
            speed: self.speed,
            range: self.range,
            attack_every: self.attack_every,
        }
    }
}

impl UnitKind {
    fn giant_direction(self, team: Team) -> Option<i32> {
        match (self, team) {
            (Self::GiantGuard, Team::Red) => Some(1),
            (Self::GiantGuard, Team::Blue) => Some(-1),
            _ => None,
        }
    }

    pub fn giant_lane(self) -> Option<Lane> {
        match self {
            Self::GiantGuard => Some(Lane::Bottom),
            Self::GiantWarlord => Some(Lane::Middle),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GiantState {
    pub max_hp: i32,
    pub expires_tick: u64,
    pub windup: Option<SkillWindup>,
    sequence: u32,
}

impl GiantState {
    pub(crate) fn new(max_hp: i32, expires_tick: u64) -> Self {
        Self {
            max_hp,
            expires_tick,
            windup: None,
            sequence: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillArea {
    pub origin_x: i32,
    pub min_x: i32,
    pub max_x: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillWindup {
    pub starts_tick: u64,
    pub impact_tick: u64,
    pub area: SkillArea,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillImpact {
    pub unit_id: u64,
    pub sequence: u32,
    pub tick: u64,
    pub kind: UnitKind,
    pub lane: Lane,
    pub team: Team,
    pub area: SkillArea,
    pub hit_count: usize,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GiantBlock {
    TeamCap,
    UnitCap,
}

impl GameState {
    pub fn check_giant_slot(&self, team: Team, rules: &Rules) -> Result<(), GiantBlock> {
        let mut count = 0;
        for unit in self.units.iter().filter(|unit| unit.team == team) {
            if unit.giant.is_some() {
                return Err(GiantBlock::TeamCap);
            }
            count += 1;
        }
        if count >= rules.max_units_per_team {
            return Err(GiantBlock::UnitCap);
        }
        Ok(())
    }
}

type Position = (u64, Team, Lane, i32, i32);

#[derive(Default)]
pub(crate) struct CombatEffects {
    pub hits: Vec<(u64, i32)>,
    pub pushes: Vec<(u64, i32)>,
    pub impacts: Vec<SkillImpact>,
}

pub(crate) fn resolve_skill(
    unit: &mut Unit,
    profile: &GiantProfile,
    positions: &[Position],
    tick: u64,
    combat: &mut CombatEffects,
) -> bool {
    let direction = unit.kind.giant_direction(unit.team);
    let (team, lane, x) = (unit.team, unit.lane, unit.x);
    let giant = unit.giant.as_mut().expect("giant units carry skill state");
    let targets = |area: SkillArea| {
        positions
            .iter()
            .filter(move |(_, other_team, other_lane, x, hp)| {
                *other_team != team
                    && *other_lane == lane
                    && *hp > 0
                    && (area.min_x..=area.max_x).contains(x)
            })
    };

    if let Some(windup) = giant.windup {
        if tick >= windup.impact_tick {
            let area = windup.area;
            let mut nearest: Vec<(i32, u64)> = targets(area)
                .map(|(id, _, _, x, _)| ((x - area.origin_x).abs(), *id))
                .collect();
            nearest.sort_unstable();
            nearest.truncate(profile.max_targets);
            for &(_, id) in &nearest {
                combat.hits.push((id, profile.skill_damage));
                if let Some(direction) = direction {
                    combat.pushes.push((id, direction * profile.push));
                }
            }
            giant.sequence += 1;
            combat.impacts.push(SkillImpact {
                unit_id: unit.id,
                sequence: giant.sequence,
                tick,
                kind: unit.kind,
                lane,
                team,
                area,
                hit_count: nearest.len(),
            });
            unit.ability_cooldown = profile.cooldown_ticks;
            giant.windup = None;
        }
        return true;
    }

    if unit.ability_cooldown > 0 {
        return false;
    }
    let (min_x, max_x) = match direction {
        Some(1) => (x + 1, x + profile.skill_range),
        Some(_) => (x - profile.skill_range, x - 1),
        None => (x - profile.skill_range, x + profile.skill_range),
    };
    let area = SkillArea {
        origin_x: x,
        min_x,
        max_x,
    };
    if targets(area).next().is_none() {
        return false;
    }
    giant.windup = Some(SkillWindup {
        starts_tick: tick,
        impact_tick: tick.saturating_add(profile.windup_ticks),
        area,
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Command;

    fn setup() -> (GameState, Rules) {
        let rules = Rules {
            wave_every_ticks: 0,
            ..Rules::default()
        };
        (GameState::new(1, &rules), rules)
    }

    fn summon(state: &mut GameState, rules: &Rules, team: Team, kind: UnitKind, x: i32) {
        state.apply(rules, &[Command::SummonGiant { team, kind }]);
        state.units.last_mut().unwrap().x = x;
    }

    fn tank(state: &mut GameState, rules: &Rules, team: Team, lane: Lane, x: i32) {
        assert!(state.spawn(team, lane, UnitKind::Tank, rules));
        state.units.last_mut().unwrap().x = x;
    }

    #[test]
    fn galaxy_hits_two_nearest_ahead_and_pushes_only_survivors() {
        let (mut state, rules) = setup();
        summon(&mut state, &rules, Team::Red, UnitKind::GiantGuard, 500);
        for x in [541, 550, 560, 450] {
            tank(&mut state, &rules, Team::Blue, Lane::Bottom, x);
        }
        tank(&mut state, &rules, Team::Blue, Lane::Middle, 500);
        state.units[2].hp = 55;
        state.step(&rules);
        let windup = state.units[0].giant.as_ref().unwrap().windup.unwrap();
        assert_eq!(windup.impact_tick, 7);
        assert_eq!(
            windup.area,
            SkillArea {
                origin_x: 500,
                min_x: 501,
                max_x: 605
            }
        );
        for _ in 0..5 {
            state.step(&rules);
        }
        assert_eq!(state.units[0].x, 500);
        let before_x = state.units[1].x;
        state.step(&rules);
        assert_eq!(state.giant_impacts[0].hit_count, 2);
        assert_eq!(state.units[0].ability_cooldown, 55);
        assert_eq!(state.units[0].giant.as_ref().unwrap().windup, None);
        assert_eq!(state.units[1].hp, 225);
        assert!(state.units[1].x >= before_x + 28);
        assert!(!state.units.iter().any(|unit| unit.id == 3));
        assert!(
            state
                .units
                .iter()
                .filter(|unit| unit.id >= 4)
                .all(|unit| unit.hp == 280)
        );
        assert_eq!(state.blue_base_hp, 1000);
    }

    #[test]
    fn lion_rechecks_its_locked_area_and_limits_damage_to_four_targets() {
        let (mut state, rules) = setup();
        summon(&mut state, &rules, Team::Blue, UnitKind::GiantWarlord, 500);
        for x in [470, 488, 517, 535, 556, 578] {
            tank(&mut state, &rules, Team::Red, Lane::Middle, x);
        }
        tank(&mut state, &rules, Team::Red, Lane::Bottom, 500);
        state.step(&rules);
        let windup = state.units[0].giant.as_ref().unwrap().windup.unwrap();
        assert_eq!(windup.impact_tick, 10);
        assert_eq!(
            windup.area,
            SkillArea {
                origin_x: 500,
                min_x: 420,
                max_x: 580
            }
        );
        for _ in 0..8 {
            state.step(&rules);
        }
        // Move one marked rival out of the area before the impact tick.
        state.units[1].x = 410;
        let mut targets: Vec<_> = state
            .units
            .iter()
            .filter(|unit| {
                unit.team == Team::Red && unit.lane == Lane::Middle && (420..=580).contains(&unit.x)
            })
            .map(|unit| ((unit.x - 500).abs(), unit.id))
            .collect();
        targets.sort_unstable();
        targets.truncate(4);
        assert_eq!(targets.len(), 4);
        state.step(&rules);
        assert_eq!(state.giant_impacts[0].hit_count, 4);
        assert_eq!(state.units[0].ability_cooldown, 70);
        for unit in &state.units[1..] {
            let was_hit = targets.iter().any(|(_, id)| *id == unit.id);
            assert_eq!(unit.hp, if was_hit { 210 } else { 280 });
        }
        assert_eq!(state.red_base_hp, 1000);
    }

    #[test]
    fn missed_attack_still_starts_its_cooldown_and_old_impacts_are_removed() {
        let (mut state, mut rules) = setup();
        rules.phase_5b.as_mut().unwrap().guard.windup_ticks = 1;
        summon(&mut state, &rules, Team::Red, UnitKind::GiantGuard, 500);
        tank(&mut state, &rules, Team::Blue, Lane::Bottom, 600);
        state.step(&rules);
        state.units[1].x = 700;
        state.step(&rules);
        assert_eq!(state.giant_impacts[0].hit_count, 0);
        assert_eq!(state.units[0].ability_cooldown, 55);
        state.units[1].x = 529;
        for _ in 0..10 {
            state.step(&rules);
        }
        assert!(state.giant_impacts.is_empty());
        assert_eq!(state.units[0].ability_cooldown, 45);
        assert!(state.units[0].giant.as_ref().unwrap().windup.is_none());
    }

    #[test]
    fn giant_slot_is_shared_and_expiration_cancels_windup() {
        let (mut state, mut rules) = setup();
        rules.phase_5b.as_mut().unwrap().lifetime_ticks = 4;
        rules.max_units_per_team = 2;
        summon(&mut state, &rules, Team::Red, UnitKind::GiantWarlord, 500);
        tank(&mut state, &rules, Team::Red, Lane::Top, 30);
        tank(&mut state, &rules, Team::Blue, Lane::Middle, 550);
        tank(&mut state, &rules, Team::Blue, Lane::Top, 970);
        assert_eq!(
            state.check_giant_slot(Team::Red, &rules),
            Err(GiantBlock::TeamCap)
        );
        assert_eq!(
            state.check_giant_slot(Team::Blue, &rules),
            Err(GiantBlock::UnitCap)
        );
        state.apply(
            &rules,
            &[Command::SummonGiant {
                team: Team::Red,
                kind: UnitKind::GiantGuard,
            }],
        );
        state.step(&rules);
        assert!(state.units[0].giant.as_ref().unwrap().windup.is_some());
        for _ in 1..12 {
            state.step(&rules);
        }
        assert_eq!(state.check_giant_slot(Team::Red, &rules), Ok(()));
        assert!(state.giant_impacts.is_empty());
        assert_eq!(state.units[1].hp, 280);
    }

    #[test]
    fn knockback_faces_the_opposing_base_and_clamps_at_the_edge() {
        let (mut state, mut rules) = setup();
        rules.phase_5b.as_mut().unwrap().guard.windup_ticks = 1;
        summon(&mut state, &rules, Team::Blue, UnitKind::GiantGuard, 30);
        tank(&mut state, &rules, Team::Red, Lane::Bottom, 5);
        state.step(&rules);
        state.step(&rules);
        assert_eq!(state.units[1].x, 0);
        assert_eq!(state.units[1].hp, 225);
    }

    #[test]
    fn death_before_impact_releases_the_slot_without_striking() {
        let (mut state, rules) = setup();
        summon(&mut state, &rules, Team::Red, UnitKind::GiantWarlord, 500);
        tank(&mut state, &rules, Team::Blue, Lane::Middle, 555);
        state.step(&rules);
        state.units[0].hp = 100;
        state.apply(
            &rules,
            &[Command::Strike {
                team: Team::Blue,
                lane: Lane::Middle,
                damage: 100,
            }],
        );
        for _ in 0..10 {
            state.step(&rules);
        }
        assert_eq!(state.units.len(), 1);
        assert_eq!(state.units[0].hp, 280);
        assert!(state.giant_impacts.is_empty());
        assert!(state.check_giant_slot(Team::Red, &rules).is_ok());
    }

    #[test]
    fn a_giant_killed_on_its_impact_tick_still_lands_the_hit() {
        let (mut state, mut rules) = setup();
        rules.phase_5b.as_mut().unwrap().guard.windup_ticks = 1;
        summon(&mut state, &rules, Team::Red, UnitKind::GiantGuard, 500);
        tank(&mut state, &rules, Team::Blue, Lane::Bottom, 522);
        state.units[0].hp = 10;
        state.units[1].cooldown = 2;
        state.step(&rules);
        assert!(state.units[0].giant.as_ref().unwrap().windup.is_some());
        state.step(&rules);
        assert_eq!(state.units.len(), 1);
        assert_eq!(state.units[0].hp, 225);
        assert_eq!(state.giant_impacts[0].hit_count, 1);
    }

    #[test]
    fn versions_without_giants_cannot_summon_them_and_finish_clears_active_giants() {
        let (_, mut rules) = setup();
        rules.version = 2;
        rules.phase_5b = None;
        rules.phase_5d = None;
        rules.phase_5e = None;
        rules.phase_5f = None;
        let mut state = GameState::new(1, &rules);
        assert!(rules.validate().is_ok());
        let command = Command::SummonGiant {
            team: Team::Red,
            kind: UnitKind::GiantGuard,
        };
        state.apply(&rules, std::slice::from_ref(&command));
        assert!(state.units.is_empty());
        rules = Rules {
            max_ticks: 1,
            ..Rules::default()
        };
        state = GameState::new(2, &rules);
        state.apply(&rules, &[command]);
        assert_eq!(state.units.len(), 1);
        state.step(&rules);
        assert!(
            state.is_finished()
                && state.units.iter().all(|unit| unit.giant.is_none())
                && state.giant_impacts.is_empty()
        );
    }
}
