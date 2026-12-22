//! Typed Herdr control requests, responses, and shared domain types.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

macro_rules! define_type {
    ($kind:ident, $item:item) => {
        $item
    };
}
crate::herdr_control_type_schema!(define_type);

impl HerdrAgentStatus {
    /// Lower values come first in both sorting and aggregation.
    pub fn priority(self) -> u8 {
        match self {
            Self::Blocked => 0,
            Self::Done => 1,
            Self::Working => 2,
            Self::Idle => 3,
            Self::Unknown => 4,
        }
    }
}

impl HerdrAgentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::OpenCode => "opencode",
            Self::Pi => "pi",
            Self::Agy => "agy",
        }
    }
}

pub fn session_snapshot(value: &Value) -> Result<HerdrSessionSnapshot, String> {
    serde_json::from_value(value.clone()).map_err(|error| error.to_string())
}

pub fn pane(value: &Value, label: &str) -> Result<HerdrPaneInfo, String> {
    serde_json::from_value(value.clone()).map_err(|error| format!("{label}: {error}"))
}

#[cfg(test)]
#[allow(
    clippy::unwrap_used,
    reason = "unit tests assert exact fixtures and fail on unexpected errors"
)]
mod tests {
    use super::*;
    use serde::de::DeserializeOwned;

    fn assert_wire_enum<T>(cases: &[(T, &str)])
    where
        T: Copy + Eq + std::fmt::Debug + Serialize + DeserializeOwned,
    {
        for &(variant, wire) in cases {
            assert_eq!(
                serde_json::to_value(variant).unwrap(),
                Value::String(wire.into())
            );
            assert_eq!(
                serde_json::from_value::<T>(Value::String(wire.into())).unwrap(),
                variant
            );
        }
        assert!(serde_json::from_value::<T>(Value::String("not_a_real_variant".into())).is_err());
    }

    #[test]
    fn closed_wire_enums_round_trip_and_reject_unknown_values() {
        assert_wire_enum(&[
            (HerdrAgentStatus::Idle, "idle"),
            (HerdrAgentStatus::Working, "working"),
            (HerdrAgentStatus::Blocked, "blocked"),
            (HerdrAgentStatus::Done, "done"),
            (HerdrAgentStatus::Unknown, "unknown"),
        ]);
        assert_wire_enum(&[
            (HerdrAgentSessionKind::Id, "id"),
            (HerdrAgentSessionKind::Path, "path"),
        ]);
        assert_wire_enum(&[
            (HerdrSplitDirection::Right, "right"),
            (HerdrSplitDirection::Down, "down"),
        ]);
        assert_wire_enum(&[
            (HerdrPaneReadSource::Visible, "visible"),
            (HerdrPaneReadSource::Recent, "recent"),
            (HerdrPaneReadSource::RecentUnwrapped, "recent_unwrapped"),
            (HerdrPaneReadSource::Detection, "detection"),
        ]);
        assert_wire_enum(&[
            (HerdrPaneReadFormat::Text, "text"),
            (HerdrPaneReadFormat::Ansi, "ansi"),
        ]);
        assert_wire_enum(&[
            (HerdrPaneZoomReason::SinglePane, "single_pane"),
            (HerdrPaneZoomReason::AlreadyZoomed, "already_zoomed"),
            (HerdrPaneZoomReason::AlreadyUnzoomed, "already_unzoomed"),
        ]);
    }
}
