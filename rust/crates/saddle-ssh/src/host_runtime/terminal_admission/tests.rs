use super::*;

fn runtime(id: &str) -> HostRuntime {
    HostRuntime {
        inner: super::super::tests::connected_runtime_inner(id),
    }
}

#[test]
fn queued_inputs_keep_their_order_and_finish_is_idempotent() {
    let runtime = runtime("admission-pending");
    runtime.bind_terminal_renderer("t".into(), "r".into(), false);
    let first = runtime
        .reserve_terminal_input("t".into(), "r".into())
        .unwrap();
    let second = runtime
        .reserve_terminal_input("t".into(), "r".into())
        .unwrap();
    assert_eq!(
        runtime.inner.state.lock().terminal_admission["t"].pending,
        [first.ticket, second.ticket]
    );
    first.finish();
    first.finish();
    assert_eq!(
        runtime.inner.state.lock().terminal_admission["t"]
            .pending
            .front(),
        Some(&second.ticket)
    );
    second.finish();
    assert!(
        runtime.inner.state.lock().terminal_admission["t"]
            .pending
            .is_empty()
    );
}

#[test]
fn detach_replacement_close_and_disconnect_settle_queued_inputs() {
    crate::runtime().unwrap().block_on(async {
        for reason in ["detach", "replace", "close", "disconnect", "suspend"] {
            let runtime = runtime(&format!("admission-{reason}"));
            runtime.bind_terminal_renderer("t".into(), "r".into(), false);
            let first = runtime
                .reserve_terminal_input("t".into(), "r".into())
                .unwrap();
            let second = runtime
                .reserve_terminal_input("t".into(), "r".into())
                .unwrap();
            let waiting = {
                let second = second.clone();
                tokio::spawn(async move { second.prepare().await })
            };
            tokio::task::yield_now().await;
            match reason {
                "detach" => runtime.detach_terminal_renderer("t".into(), "r".into()),
                "replace" => runtime.bind_terminal_renderer("t".into(), "new".into(), false),
                "close" => runtime.close_terminal("t".into()),
                "suspend" => runtime.suspend_terminal("t".into()),
                _ => {
                    runtime.inner.state.lock().disconnect();
                    runtime.inner.terminal_settled.notify_waiters();
                }
            }
            assert!(
                tokio::time::timeout(std::time::Duration::from_secs(1), waiting)
                    .await
                    .unwrap()
                    .unwrap()
                    .is_err()
            );
            assert!(first.write("obsolete".into()).await.is_err());
            assert!(second.write("obsolete".into()).await.is_err());
            first.finish();
            second.finish();
        }
    });
}

#[test]
fn replacing_a_renderer_rejects_old_intent() {
    let runtime = runtime("admission-replacement");
    runtime.bind_terminal_renderer("t".into(), "old".into(), false);
    runtime.detach_terminal_renderer("t".into(), "old".into());
    runtime.bind_terminal_renderer("t".into(), "new".into(), false);
    assert!(
        runtime
            .reserve_terminal_input("t".into(), "old".into())
            .is_err()
    );
    runtime.update_terminal_renderer(
        "t".into(),
        "old".into(),
        true,
        true,
        HostTerminalGeometry::normalized(1, 1, 0, 0),
        None,
    );
    assert!(!runtime.inner.state.lock().terminal_admission["t"].ready);
}
