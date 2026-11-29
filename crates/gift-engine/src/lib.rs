//! Version 1 demo gift mapping. IDs are not TikTok gift IDs.

use game_core::{Command, Lane, Team, UnitKind};

#[derive(Clone, Debug, PartialEq)]
pub enum GiftMapping {
    Commands(Vec<Command>),
    UnknownGift,
    InvalidCount,
}

pub fn selected_team(comment: &str) -> Option<Team> {
    match comment.trim().to_lowercase().as_str() {
        "#red" | "red" | "#do" | "đỏ" => Some(Team::Red),
        "#blue" | "blue" | "#xanh" | "xanh" => Some(Team::Blue),
        _ => None,
    }
}

pub fn commands_for_gift(gift_id: &str, count: u8, team: Team) -> GiftMapping {
    if !(1..=20).contains(&count) {
        return GiftMapping::InvalidCount;
    }
    let n = count;
    match gift_id {
        "demo_soldier" => GiftMapping::Commands(vec![Command::Spawn {
            team,
            lane: Lane::Middle,
            kind: UnitKind::Soldier,
            count: n,
        }]),
        "demo_archer" => GiftMapping::Commands(vec![Command::Spawn {
            team,
            lane: Lane::Top,
            kind: UnitKind::Archer,
            count: n,
        }]),
        "demo_tank" => GiftMapping::Commands(vec![Command::Spawn {
            team,
            lane: Lane::Bottom,
            kind: UnitKind::Tank,
            count: n,
        }]),
        "demo_hero" if n == 1 => GiftMapping::Commands(vec![Command::Spawn {
            team,
            lane: Lane::Middle,
            kind: UnitKind::Hero,
            count: 1,
        }]),
        "demo_hero" => GiftMapping::InvalidCount,
        "demo_heal" => GiftMapping::Commands(vec![Command::HealBase {
            team,
            amount: (40 * i32::from(n)).min(300),
        }]),
        "demo_strike" => GiftMapping::Commands(vec![Command::Strike {
            team,
            lane: Lane::Middle,
            damage: (15 * i32::from(n)).min(100),
        }]),
        _ => GiftMapping::UnknownGift,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_known_ids_only() {
        assert_eq!(
            commands_for_gift("unknown", 1, Team::Red),
            GiftMapping::UnknownGift
        );
        assert_eq!(
            commands_for_gift("demo_soldier", 2, Team::Red),
            GiftMapping::Commands(vec![Command::Spawn {
                team: Team::Red,
                lane: Lane::Middle,
                kind: UnitKind::Soldier,
                count: 2,
            }])
        );
    }

    #[test]
    fn hero_combo_is_rejected_and_effects_are_capped() {
        assert_eq!(
            commands_for_gift("demo_hero", 2, Team::Red),
            GiftMapping::InvalidCount
        );
        assert_eq!(
            commands_for_gift("demo_heal", 20, Team::Red),
            GiftMapping::Commands(vec![Command::HealBase {
                team: Team::Red,
                amount: 300
            }])
        );
        assert_eq!(
            commands_for_gift("demo_strike", 20, Team::Blue),
            GiftMapping::Commands(vec![Command::Strike {
                team: Team::Blue,
                lane: Lane::Middle,
                damage: 100
            }])
        );
    }

    #[test]
    fn team_aliases_are_case_insensitive() {
        assert_eq!(selected_team(" ĐỎ "), Some(Team::Red));
        assert_eq!(selected_team(" #BLUE "), Some(Team::Blue));
    }
}
