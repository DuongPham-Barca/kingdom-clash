//! Versioned game effects and the offline gift catalog.

use game_core::{Command, Lane, Team, UnitKind};
use serde::Deserialize;
use std::sync::LazyLock;

#[derive(Deserialize)]
struct MockGift {
    ids: Vec<String>,
    effect: String,
    giant: Option<UnitKind>,
}

static MOCK_GIFTS: LazyLock<Vec<MockGift>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../config/mock-tiktok-gifts.json"))
        .expect("valid bundled mock TikTok gift catalog")
});

fn mock_gift(gift_id: &str) -> Option<&'static MockGift> {
    MOCK_GIFTS
        .iter()
        .find(|gift| gift.ids.iter().any(|id| id == gift_id))
}

pub fn giant_kind_for_mock_gift(gift_id: &str, rules_version: u16) -> Option<UnitKind> {
    if !matches!(rules_version, 3 | 4) {
        return None;
    }
    mock_gift(gift_id).and_then(|gift| gift.giant)
}

pub fn commands_for_mock_gift(
    gift_id: &str,
    count: u8,
    team: Team,
    rules_version: u16,
) -> GiftMapping {
    if let Some(kind) = giant_kind_for_mock_gift(gift_id, rules_version) {
        return if count == 1 {
            GiftMapping::Giant(kind)
        } else {
            GiftMapping::InvalidCount
        };
    }
    let effect = mock_gift(gift_id).map_or(gift_id, |gift| gift.effect.as_str());
    commands_for_gift(effect, count, team)
}

#[derive(Clone, Debug, PartialEq)]
pub enum GiftMapping {
    Commands(Vec<Command>),
    Giant(UnitKind),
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
    fn verified_mock_ids_keep_their_configured_game_effects() {
        for (id, effect) in [
            ("5655", "demo_soldier"),
            ("5487", "demo_archer"),
            ("5658", "demo_heal"),
            ("5660", "demo_strike"),
            ("5924", "demo_strike"),
            ("11046", "demo_tank"),
            ("6369", "demo_hero"),
        ] {
            assert_eq!(
                commands_for_mock_gift(id, 1, Team::Red, 2),
                commands_for_gift(effect, 1, Team::Red)
            );
        }
        assert_eq!(
            commands_for_mock_gift("6369", 5, Team::Blue, 2),
            GiftMapping::InvalidCount
        );
        assert_eq!(
            commands_for_mock_gift("Rose", 1, Team::Blue, 3),
            GiftMapping::UnknownGift
        );
    }

    #[test]
    fn versions_three_and_four_trigger_giants_from_the_catalog_ids() {
        for (id, kind) in [
            ("11046", UnitKind::GiantGuard),
            ("6369", UnitKind::GiantWarlord),
        ] {
            assert_eq!(
                commands_for_mock_gift(id, 1, Team::Blue, 3),
                GiftMapping::Giant(kind)
            );
            assert_eq!(
                commands_for_mock_gift(id, 2, Team::Blue, 3),
                GiftMapping::InvalidCount
            );
            assert_eq!(
                commands_for_mock_gift(id, 1, Team::Blue, 4),
                GiftMapping::Giant(kind)
            );
            assert!(matches!(
                commands_for_mock_gift(id, 1, Team::Blue, 1),
                GiftMapping::Commands(_)
            ));
        }
        assert!(matches!(
            commands_for_mock_gift("demo_hero", 1, Team::Blue, 3),
            GiftMapping::Commands(_)
        ));
        assert!(matches!(
            commands_for_mock_gift("demo_tank", 2, Team::Blue, 3),
            GiftMapping::Commands(_)
        ));
        assert_eq!(
            commands_for_mock_gift("giant_guard", 1, Team::Blue, 3),
            GiftMapping::UnknownGift
        );
    }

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
