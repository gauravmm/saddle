//! Opt-in native microbenchmark; excludes SSH, JS persistence, and UI work.
use std::hint::black_box;

use super::*;
use crate::herdr_api::HerdrAgentKind;
use crate::test_allocations::measured_with_peak;

const BATCHES: u32 = 10;

fn fixture(panes: usize) -> HostState {
    let mut snapshot = tests::snapshot();
    snapshot.panes = (1..=panes)
        .map(|index| tests::pane(&format!("p{index}"), "w1", "t1", HerdrAgentStatus::Idle))
        .collect();
    snapshot.agents = snapshot
        .panes
        .iter()
        .map(|pane| {
            let mut agent = tests::agent(&pane.pane_id, HerdrAgentKind::Codex, &pane.pane_id);
            agent.agent_status = pane.agent_status;
            agent
        })
        .collect();
    let mut state = HostState::default();
    state.connection_installed(1);
    let token = state.begin_sync(1);
    assert_eq!(
        state.complete_sync(token, snapshot, 1),
        ApplyResult::Applied
    );
    state.take_agent_status_transitions();
    state
}

fn measure<T>(panes: usize, event: &str, phase: &str, operation: impl FnOnce() -> T) {
    let (_, ns, allocations, bytes, peak) = measured_with_peak(operation);
    println!(
        "{}",
        serde_json::json!({
            "panes": panes, "event": event, "phase": phase, "batches": BATCHES,
            "ns": ns, "allocations": allocations, "allocatedBytes": bytes, "peakLiveIncreaseBytes": peak,
        })
    );
}

#[test]
#[ignore = "release microbenchmark; run host_state::benchmark with --ignored --nocapture"]
fn snapshot_and_cache_benchmark() {
    for panes in [10, 100, 1_000] {
        let mut state = fixture(panes);
        let snapshot = state.snapshot.as_mut().unwrap();
        measure(panes, "all", "validation", || {
            for _ in 0..BATCHES {
                validate_snapshot(black_box(snapshot)).unwrap();
            }
        });
        measure(panes, "all", "normalization", || {
            for _ in 0..BATCHES {
                normalize_snapshot(black_box(snapshot));
            }
        });
        measure(panes, "all", "cache_export", || {
            for _ in 0..BATCHES {
                black_box(state.export_offline_cache(None).unwrap());
            }
        });
        measure(panes, "all", "projection", || {
            for _ in 0..BATCHES {
                black_box(state.projection());
            }
        });
        measure(panes, "all", "projection_and_uniffi", || {
            for _ in 0..BATCHES {
                let mut wire = Vec::new();
                <HostStateSnapshot as uniffi::Lower<crate::UniFfiTag>>::write(
                    state.projection(),
                    &mut wire,
                );
                black_box(wire);
            }
        });
    }
}
