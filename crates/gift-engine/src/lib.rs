//! Example gift IDs for development. Real platform IDs need verified mapping.

use game_core::{Command, Lane, Team, UnitKind};

pub fn selected_team(comment: &str) -> Option<Team> {
    match comment.trim().to_ascii_lowercase().as_str() {
        "#red" | "red" | "#do" | "đỏ" => Some(Team::Red),
        "#blue" | "blue" | "#xanh" | "xanh" => Some(Team::Blue),
        _ => None,
    }
}

pub fn commands_for_gift(gift_id: &str, count: u8, team: Team) -> Vec<Command> {
    let n = count.clamp(1, 20);
    match gift_id {
        "demo_soldier" => vec![Command::Spawn {
            team,
            lane: Lane::Middle,
            kind: UnitKind::Soldier,
            count: n,
        }],
        "demo_archer" => vec![Command::Spawn {
            team,
            lane: Lane::Top,
            kind: UnitKind::Archer,
            count: n,
        }],
        "demo_tank" => vec![Command::Spawn {
            team,
            lane: Lane::Bottom,
            kind: UnitKind::Tank,
            count: n,
        }],
        "demo_hero" => vec![Command::Spawn {
            team,
            lane: Lane::Middle,
            kind: UnitKind::Hero,
            count: 1,
        }],
        "demo_heal" => vec![Command::HealBase {
            team,
            amount: 40 * i32::from(n),
        }],
        "demo_strike" => vec![Command::Strike {
            team,
            lane: Lane::Middle,
            damage: 15 * i32::from(n),
        }],
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_only_known_demo_ids() {
        assert!(commands_for_gift("unknown", 1, Team::Red).is_empty());
        assert_eq!(
            commands_for_gift("demo_soldier", 2, Team::Red),
            vec![Command::Spawn {
                team: Team::Red,
                lane: Lane::Middle,
                kind: UnitKind::Soldier,
                count: 2
            }]
        );
    }
}
