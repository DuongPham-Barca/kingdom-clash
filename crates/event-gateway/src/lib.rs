//! Validated source-neutral input for the mock adapter and future LIVE adapters.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    Comment,
    Gift,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct EventInput {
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
        if self.event_id.is_empty() || self.event_id.len() > 128 {
            return Err("invalid event_id");
        }
        if self.user_id.is_empty() || self.user_id.len() > 128 {
            return Err("invalid user_id");
        }
        if self.count == 0 || self.count > 20 {
            return Err("count must be 1..20");
        }
        match self.kind {
            EventKind::Comment
                if self
                    .comment
                    .as_ref()
                    .is_none_or(|s| s.is_empty() || s.len() > 256) =>
            {
                Err("invalid comment")
            }
            EventKind::Gift
                if self
                    .gift_id
                    .as_ref()
                    .is_none_or(|s| s.is_empty() || s.len() > 128) =>
            {
                Err("invalid gift_id")
            }
            _ => Ok(()),
        }
    }
}

/// One session's event keys. Replace with a persistent unique constraint before real LIVE use.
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

    #[test]
    fn duplicate_is_ignored_within_source() {
        let mut keys = MemoryDeduper::default();
        assert!(keys.accept("mock", "1"));
        assert!(!keys.accept("mock", "1"));
        assert!(keys.accept("other", "1"));
    }
}
