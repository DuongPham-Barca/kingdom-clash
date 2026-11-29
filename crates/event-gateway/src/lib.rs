//! Versioned, validated input for the mock adapter.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const EVENT_VERSION: u8 = 1;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    Comment,
    Gift,
}

/// HTTP payload accepted by the dev-only mock endpoint.
/// Real LIVE adapters must translate their source events into this contract.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct EventInput {
    pub version: u8,
    pub event_id: String,
    pub user_id: String,
    pub kind: EventKind,
    #[serde(default)]
    pub comment: Option<String>,
    #[serde(default)]
    pub gift_id: Option<String>,
    #[serde(default = "one")]
    pub count: u8,
}

fn one() -> u8 {
    1
}

impl EventInput {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.version != EVENT_VERSION {
            return Err("unsupported_version");
        }
        if self.event_id.is_empty()
            || self.event_id.len() > 128
            || self.event_id.trim() != self.event_id
        {
            return Err("invalid_event_id");
        }
        if self.user_id.is_empty()
            || self.user_id.len() > 128
            || self.user_id.trim() != self.user_id
        {
            return Err("invalid_user_id");
        }
        match self.kind {
            EventKind::Comment => {
                if self.gift_id.is_some() || self.count != 1 {
                    return Err("invalid_comment_fields");
                }
                if self
                    .comment
                    .as_ref()
                    .is_none_or(|s| s.trim().is_empty() || s.len() > 256)
                {
                    return Err("invalid_comment");
                }
            }
            EventKind::Gift => {
                if self.comment.is_some() {
                    return Err("invalid_gift_fields");
                }
                if self
                    .gift_id
                    .as_ref()
                    .is_none_or(|s| s.is_empty() || s.len() > 128 || s.trim() != s)
                {
                    return Err("invalid_gift_id");
                }
                if self.count == 0 || self.count > 20 {
                    return Err("count_must_be_1_to_20");
                }
            }
        }
        Ok(())
    }
}

/// Dev-only in-memory dedupe. PostgreSQL unique(source, source_event_key)
/// remains authoritative when a database is configured.
#[derive(Default)]
pub struct MemoryDeduper(HashSet<String>);

impl MemoryDeduper {
    pub fn accept(&mut self, source: &str, event_id: &str) -> bool {
        self.0.insert(format!("{source}:{event_id}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn comment() -> EventInput {
        EventInput {
            version: EVENT_VERSION,
            event_id: "event-1".into(),
            user_id: "viewer-1".into(),
            kind: EventKind::Comment,
            comment: Some("#red".into()),
            gift_id: None,
            count: 1,
        }
    }

    #[test]
    fn duplicate_is_ignored_within_source() {
        let mut keys = MemoryDeduper::default();
        assert!(keys.accept("mock", "1"));
        assert!(!keys.accept("mock", "1"));
        assert!(keys.accept("other", "1"));
    }

    #[test]
    fn version_and_shape_are_checked() {
        let mut event = comment();
        assert!(event.validate().is_ok());
        event.version = 2;
        assert_eq!(event.validate(), Err("unsupported_version"));
        event.version = EVENT_VERSION;
        event.gift_id = Some("demo_soldier".into());
        assert_eq!(event.validate(), Err("invalid_comment_fields"));
        event.gift_id = None;
        event.count = 2;
        assert_eq!(event.validate(), Err("invalid_comment_fields"));
    }

    #[test]
    fn unknown_json_fields_are_rejected() {
        let json = r##"{"version":1,"event_id":"e","user_id":"u","kind":"comment","comment":"#red","extra":true}"##;
        assert!(serde_json::from_str::<EventInput>(json).is_err());
    }
}
