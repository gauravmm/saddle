use super::*;
use crate::{clear_host_runtime_event_sink, create_host_runtime, set_host_runtime_event_sink};

const TERMINAL_ID: &str = "test-terminal";

#[test]
fn exhausted_terminal_setup_can_be_retried_instead_of_waiting_forever() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        // Connected runtime metadata with no installed SSH transport makes
        // ensure_herdr_server fail before a bridge can be created.
        let inner = super::super::tests::connected_runtime_inner("terminal-setup-failure");
        let runtime = HostRuntime {
            inner: inner.clone(),
        };
        runtime.bind_terminal_renderer(TERMINAL_ID.into(), "r".into(), false);
        runtime.update_terminal_renderer(
            TERMINAL_ID.into(),
            "r".into(),
            true,
            true,
            HostTerminalGeometry::normalized(80, 24, 8, 16),
            None,
        );
        let first = runtime.reserve_terminal_input(TERMINAL_ID.into(), "r".into())?;
        let second = runtime.reserve_terminal_input(TERMINAL_ID.into(), "r".into())?;
        assert!(
            runtime
                .open_terminal(TERMINAL_ID.into(), 80, 24, 8, 16)
                .await
                .is_err()
        );
        let state = inner.state.lock().terminals[TERMINAL_ID].clone();
        assert!(
            inner.state.lock().terminal_admission[TERMINAL_ID]
                .pending
                .is_empty()
        );
        assert!(first.prepare().await.is_err());
        assert!(second.prepare().await.is_err());
        first.finish();
        second.finish();
        let retried = tokio::time::timeout(
            Duration::from_secs(20),
            runtime.open_terminal(TERMINAL_ID.into(), 80, 24, 8, 16),
        )
        .await;
        runtime.close_terminal(TERMINAL_ID.into());
        assert_eq!(state.state, HostTerminalState::Failed);
        assert!(!state.retry_running);
        assert!(
            retried.is_ok(),
            "retry must start a new attempt, not wait on a departed worker"
        );
        assert!(retried?.is_err());
        Ok(())
    })
}

#[test]
fn completion_credit_publishes_next_batch_off_the_calling_thread_and_detach_stops_it() {
    use crate::terminal_delivery::{self, TerminalDeliveryBatch, TerminalDeliveryEventSink};
    struct Sink(
        std::sync::mpsc::Sender<(TerminalDeliveryBatch, std::thread::ThreadId)>,
        std::sync::mpsc::Sender<()>,
    );
    impl Drop for Sink {
        fn drop(&mut self) {
            let _ = self.1.send(());
        }
    }
    impl TerminalDeliveryEventSink for Sink {
        fn ready(&self, _: String, _: String, _: u64, batch: TerminalDeliveryBatch) {
            self.0
                .send((batch, std::thread::current().id()))
                .expect("record batch");
        }
    }
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    let (sender, receiver) = std::sync::mpsc::channel();
    let (released, release) = std::sync::mpsc::channel();
    let sink = Arc::new(Sink(sender, released));
    let weak = Arc::downgrade(&sink);
    terminal_delivery::set_terminal_delivery_event_sink(sink);
    let generation = terminal_delivery::attach_terminal_delivery(
        "push-host".into(),
        "push-pane".into(),
        "key".into(),
        "identity".into(),
    );
    assert!(terminal_delivery::deliver_bytes(
        "push-host",
        "push-pane",
        &vec![b'x'; 150_001],
        None,
        generation,
        (1, 0),
    ));
    let (first, _) = receiver
        .recv_timeout(Duration::from_secs(1))
        .expect("first batch");
    assert!(receiver.try_recv().is_err());
    terminal_delivery::acknowledge_terminal_delivery_batch(
        generation,
        first.batch_id.parse().expect("batch id"),
    );
    let (next, thread) = receiver
        .recv_timeout(Duration::from_secs(2))
        .expect("next batch");
    assert_ne!(thread, std::thread::current().id());
    let (_, thread) = receiver
        .recv_timeout(Duration::from_secs(2))
        .expect("pipelined batch");
    assert_ne!(thread, std::thread::current().id());
    terminal_delivery::detach_terminal_delivery("push-host".into(), "push-pane".into(), generation);
    terminal_delivery::acknowledge_terminal_delivery_batch(
        generation,
        next.batch_id.parse().expect("batch id"),
    );
    assert!(receiver.try_recv().is_err());
    terminal_delivery::clear();
    release
        .recv_timeout(Duration::from_secs(2))
        .expect("sink released");
    assert!(weak.upgrade().is_none());
}

#[test]
fn renderer_mailboxes_preserve_chunks_and_isolate_replacement_and_hosts() {
    use crate::terminal_delivery::{
        acknowledge_terminal_delivery_batch, attach_terminal_delivery, deliver_bytes,
        detach_terminal_delivery, take_terminal_delivery_batch,
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    let first = "renderer-delivery-host-a".to_owned();
    let second = "renderer-delivery-host-b".to_owned();
    let terminal = "shared-pane".to_owned();
    let generation = attach_terminal_delivery(
        first.clone(),
        terminal.clone(),
        "key-a".into(),
        "old".into(),
    );
    let other = attach_terminal_delivery(
        second.clone(),
        terminal.clone(),
        "key-b".into(),
        "other".into(),
    );
    let raw: Vec<u8> = (0..150_001)
        .map(|index| u8::try_from(index % 256).expect("byte"))
        .collect();
    assert!(deliver_bytes(
        &first,
        &terminal,
        &raw,
        Some((7, true)),
        generation,
        (1, 0)
    ));
    assert!(take_terminal_delivery_batch(second.clone(), terminal.clone(), other).is_none());
    let mut restored = Vec::new();
    let mut finals = Vec::new();
    while let Some(batch) =
        take_terminal_delivery_batch(first.clone(), terminal.clone(), generation)
    {
        let value: serde_json::Value = serde_json::from_str(&batch.json).expect("packet");
        assert!(batch.json.len() < 66_000);
        for output in value[4].as_array().expect("outputs") {
            assert_eq!(output["seq"], 7);
            assert_eq!(output["full"], true);
            finals.push(output["final"].as_bool().expect("final"));
            restored.extend(
                STANDARD
                    .decode(output["data"].as_str().expect("base64"))
                    .expect("bytes"),
            );
        }
        acknowledge_terminal_delivery_batch(generation, batch.batch_id.parse().expect("batch id"));
    }
    assert_eq!(restored, raw);
    assert_eq!(finals, [false, false, false, true]);
    let replacement = attach_terminal_delivery(
        first.clone(),
        terminal.clone(),
        "key-a".into(),
        "new".into(),
    );
    assert!(deliver_bytes(
        &first,
        &terminal,
        b"stale",
        None,
        generation,
        (1, 0)
    ));
    detach_terminal_delivery(first.clone(), terminal.clone(), generation);
    assert!(take_terminal_delivery_batch(first.clone(), terminal.clone(), replacement).is_none());
    assert!(deliver_bytes(
        &first,
        &terminal,
        b"new",
        None,
        replacement,
        (1, 0)
    ));
    let batch = take_terminal_delivery_batch(first.clone(), terminal.clone(), replacement)
        .expect("replacement batch");
    let value: serde_json::Value = serde_json::from_str(&batch.json).expect("replacement packet");
    assert_eq!(value[1], "new");
    assert_eq!(value[4][0]["data"], STANDARD.encode(b"new"));
    detach_terminal_delivery(first, terminal.clone(), replacement);
    detach_terminal_delivery(second, terminal, other);
}

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

/// The smallest offline core: one Unix socket behind the loopback SSH
/// fixture's streamlocal forward, driven step by step by the test so every
/// interleaving is chosen rather than timed.
struct FakeCore {
    stream: tokio::net::UnixStream,
    decoder: herdr_protocol::hc::wire::Decoder,
    frames: std::collections::VecDeque<herdr_protocol::hc::wire::Frame>,
    channel_frames: Vec<herdr_protocol::hc::wire::Frame>,
    next_channel: u32,
}

impl FakeCore {
    async fn accept(listener: &tokio::net::UnixListener) -> TestResult<Self> {
        Self::welcome(Self::hello(listener).await?).await
    }

    /// Accept a connection and read its hello, leaving the handshake open.
    async fn hello(listener: &tokio::net::UnixListener) -> TestResult<tokio::net::UnixStream> {
        use tokio::io::AsyncBufReadExt;
        let (stream, _) = listener.accept().await?;
        let mut reader = tokio::io::BufReader::new(stream);
        let mut hello = String::new();
        reader.read_line(&mut hello).await?;
        assert!(hello.contains("\"method\":\"hello\""), "{hello}");
        // The client sends nothing more until the hello is answered.
        assert!(reader.buffer().is_empty());
        Ok(reader.into_inner())
    }

    /// Complete a handshake started by [`FakeCore::hello`].
    async fn welcome(mut stream: tokio::net::UnixStream) -> TestResult<Self> {
        use tokio::io::AsyncWriteExt;
        let reply = serde_json::json!({"jsonrpc":"2.0","id":0,"result":{
            "generation":herdr_protocol::hc::GENERATION,"version":"0.1.16","framed":true,
            "core":{"id":"fake-core","name":"fake"},
            "methods":herdr_protocol::hc::generated::METHODS,"features":[]}});
        stream.write_all(format!("{reply}\n").as_bytes()).await?;
        let mut core = Self {
            stream,
            decoder: herdr_protocol::hc::wire::Decoder::default(),
            frames: std::collections::VecDeque::new(),
            channel_frames: Vec::new(),
            next_channel: 2,
        };
        let (id, _) = core.request("events.subscribe").await?;
        core.reply(id, serde_json::json!({"channel":1,"seq":1,"terminals":[]}))
            .await?;
        Ok(core)
    }

    async fn frame(&mut self) -> TestResult<herdr_protocol::hc::wire::Frame> {
        use tokio::io::AsyncReadExt;
        loop {
            if let Some(frame) = self.frames.pop_front() {
                return Ok(frame);
            }
            let mut bytes = [0; 8192];
            let read = self.stream.read(&mut bytes).await?;
            if read == 0 {
                return Err("core client closed the socket".into());
            }
            self.frames.extend(self.decoder.push(&bytes[..read])?);
        }
    }

    /// The next RPC, recording any terminal-channel frames sent before it.
    async fn request(&mut self, method: &str) -> TestResult<(u64, serde_json::Value)> {
        loop {
            let frame = self.frame().await?;
            if frame.channel != 0 {
                self.channel_frames.push(frame);
                continue;
            }
            let value: serde_json::Value = serde_json::from_slice(&frame.payload)?;
            assert_eq!(value["method"], method, "unexpected RPC {value}");
            let id = value["id"].as_u64().ok_or("request without id")?;
            return Ok((id, value["params"].clone()));
        }
    }

    async fn send(
        &mut self,
        channel: u32,
        kind: herdr_protocol::hc::wire::Kind,
        payload: Vec<u8>,
    ) -> TestResult {
        use tokio::io::AsyncWriteExt;
        let bytes = herdr_protocol::hc::wire::Frame {
            channel,
            kind,
            payload,
        }
        .encode()?;
        self.stream.write_all(&bytes).await?;
        Ok(())
    }

    async fn reply(&mut self, id: u64, result: serde_json::Value) -> TestResult {
        let body = serde_json::json!({"jsonrpc":"2.0","id":id,"result":result});
        self.send(
            0,
            herdr_protocol::hc::wire::Kind::Data,
            body.to_string().into_bytes(),
        )
        .await
    }

    /// Accept a pending `terminal.attach` and return its new channel.
    async fn attach(&mut self, id: u64) -> TestResult<u32> {
        let channel = self.next_channel;
        self.next_channel += 1;
        self.reply(
            id,
            serde_json::json!({"channel":channel,"terminal":{
                "address":TERMINAL_ID,"labels":{},"argv":["sh"],"cwd":"/tmp",
                "state":"live","created_ms":1,"screen":"exact","cols":80,"rows":24}}),
        )
        .await?;
        Ok(channel)
    }

    async fn expect_attach(&mut self) -> TestResult<u64> {
        let (id, params) = self.request("terminal.attach").await?;
        assert_eq!(params["terminal"], TERMINAL_ID);
        Ok(id)
    }

    /// Wait until the client has sent `kind` on `channel`.
    async fn expect_channel_frame(
        &mut self,
        channel: u32,
        kind: herdr_protocol::hc::wire::Kind,
    ) -> TestResult {
        loop {
            if self
                .channel_frames
                .iter()
                .any(|frame| frame.channel == channel && frame.kind == kind)
            {
                return Ok(());
            }
            let frame = self.frame().await?;
            assert_ne!(
                frame.channel, 0,
                "unexpected RPC while waiting for a stream frame"
            );
            self.channel_frames.push(frame);
        }
    }
}

struct CoreTerminalFixture {
    runtime: Arc<HostRuntime>,
    ssh: crate::ssh::ReverseForwardFixture,
    listener: tokio::net::UnixListener,
    _directory: tempfile::TempDir,
}

impl CoreTerminalFixture {
    async fn new(id: &str) -> TestResult<Self> {
        let directory = tempfile::tempdir()?;
        let socket = directory.path().join("core.sock");
        let listener = tokio::net::UnixListener::bind(&socket)?;
        let ssh = crate::ssh::ReverseForwardFixture::with_commands(
            true,
            Duration::ZERO,
            Some(std::collections::BTreeMap::new()),
        )
        .await?;
        let mut config = super::super::tests::config();
        config.runtime_id = id.to_owned();
        config.socket_path = Some(socket.to_string_lossy().into_owned());
        let runtime = create_host_runtime(config)?;
        {
            let mut state = runtime.inner.state.lock();
            state.connection = HostConnectionState::Connected;
            state.generation = 1;
            state.protocol = Some(herdr_protocol::hc::GENERATION);
        }
        runtime.inner.herdr.install(1, ssh.ssh.clone());
        Ok(Self {
            runtime,
            ssh,
            listener,
            _directory: directory,
        })
    }

    fn open(&self) -> tokio::task::JoinHandle<Result<(), HostRuntimeError>> {
        let runtime = self.runtime.clone();
        tokio::spawn(async move {
            runtime
                .open_terminal(TERMINAL_ID.into(), 80, 24, 8, 16)
                .await
        })
    }

    fn epoch(&self) -> u64 {
        self.runtime.inner.state.lock().terminals[TERMINAL_ID].operation_epoch
    }
}

const CORE_TEST_TIMEOUT: Duration = Duration::from_secs(10);

#[test]
fn core_terminal_open_commits_the_attachment_and_focuses_it() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-open").await?;
        let opening = fixture.open();
        let mut core = FakeCore::accept(&fixture.listener).await?;
        let id = core.expect_attach().await?;
        let channel = core.attach(id).await?;
        tokio::time::timeout(CORE_TEST_TIMEOUT, opening).await???;
        core.expect_channel_frame(channel, herdr_protocol::hc::wire::Kind::Focus)
            .await?;

        assert!(fixture.runtime.has_terminal(TERMINAL_ID.into()));
        let bridge = live_terminal_bridge_id(&fixture.runtime.inner, TERMINAL_ID);
        assert!(bridge.is_some());
        assert_eq!(
            active_herdr_terminal_bridge_id(&fixture.runtime.inner.id, TERMINAL_ID),
            bridge
        );
        // Recovery stayed on the same SSH connection and core.
        assert!(fixture.ssh.ssh.is_alive());
        assert_eq!(fixture.runtime.inner.state.lock().generation, 1);
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

#[test]
fn retry_during_handshake_cannot_commit_the_released_attachment() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-retry-during-handshake").await?;
        let first = fixture.open();
        let mut core = FakeCore::accept(&fixture.listener).await?;
        let first_request = core.expect_attach().await?;
        let first_epoch = fixture.epoch();
        fixture.runtime.close_terminal(TERMINAL_ID.into());

        let second = fixture.open();
        let second_request = core.expect_attach().await?;
        let second_epoch = fixture.epoch();
        // The released open's attachment arrives only after its successor
        // has started; it must be discarded, not committed.
        let stale_channel = core.attach(first_request).await?;
        let old_result = tokio::time::timeout(CORE_TEST_TIMEOUT, first).await??;
        core.expect_channel_frame(stale_channel, herdr_protocol::hc::wire::Kind::Close)
            .await?;
        let channel = core.attach(second_request).await?;
        tokio::time::timeout(CORE_TEST_TIMEOUT, second).await???;

        assert_ne!(first_epoch, second_epoch);
        assert!(
            matches!(old_result, Err(HostRuntimeError::StaleOperation(_))),
            "{old_result:?}"
        );
        assert!(fixture.runtime.has_terminal(TERMINAL_ID.into()));
        core.expect_channel_frame(channel, herdr_protocol::hc::wire::Kind::Focus)
            .await?;
        assert!(
            !core
                .channel_frames
                .iter()
                .any(|frame| frame.channel == channel
                    && frame.kind == herdr_protocol::hc::wire::Kind::Close),
            "the committed attachment must stay open"
        );
        // Recovery stayed on the same SSH connection and core.
        assert!(fixture.ssh.ssh.is_alive());
        assert_eq!(fixture.runtime.inner.state.lock().generation, 1);
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

impl CoreTerminalFixture {
    /// Open the terminal and let the core accept the attachment.
    async fn attached(&self, core: Option<FakeCore>) -> TestResult<(FakeCore, u32)> {
        let opening = self.open();
        let mut core = match core {
            Some(core) => core,
            None => FakeCore::accept(&self.listener).await?,
        };
        let id = core.expect_attach().await?;
        let channel = core.attach(id).await?;
        tokio::time::timeout(CORE_TEST_TIMEOUT, opening).await???;
        Ok((core, channel))
    }

    /// Recovery commits off the test task; wait for that state, not a delay.
    async fn wait_until(&self, condition: impl Fn(&RuntimeInner) -> bool) -> TestResult {
        tokio::time::timeout(CORE_TEST_TIMEOUT, async {
            while !condition(&self.runtime.inner) {
                tokio::task::yield_now().await;
            }
        })
        .await?;
        Ok(())
    }
}

#[test]
fn process_exit_retires_only_the_current_attachment_without_recovery() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-exit").await?;
        let (mut core, channel) = fixture.attached(None).await?;
        let inner = &fixture.runtime.inner;
        let bridge = live_terminal_bridge_id(inner, TERMINAL_ID).ok_or("no bridge")?;
        let sink = Arc::new(super::super::tests::RecordingRuntimeSink {
            events: parking_lot::Mutex::new(Vec::new()),
        });
        set_host_runtime_event_sink(sink.clone());
        crate::host_runtime::terminal_bridge_closed(
            &inner.id,
            TERMINAL_ID,
            bridge + 1,
            String::new(),
            true,
        );
        assert!(fixture.runtime.has_terminal(TERMINAL_ID.into()));
        core.send(
            channel,
            herdr_protocol::hc::wire::Kind::Close,
            br#"{"reason":"exited","exit_code":0}"#.to_vec(),
        )
        .await?;
        fixture
            .wait_until(|_| {
                sink.events.lock().iter().any(|e| matches!(
            e, HostRuntimeEvent::TerminalExited { terminal_id, .. } if terminal_id == TERMINAL_ID
        ))
            })
            .await?;
        clear_host_runtime_event_sink();
        assert!(!inner.state.lock().terminals.contains_key(TERMINAL_ID));
        assert!(
            !inner
                .state
                .lock()
                .terminal_admission
                .contains_key(TERMINAL_ID)
        );
        assert!(fixture.ssh.ssh.is_alive());
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

#[test]
fn reopening_a_retained_bridge_republishes_readiness_without_reattaching() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-retained-terminal-readiness").await?;
        let (mut core, channel) = fixture.attached(None).await?;
        let bridge = live_terminal_bridge_id(&fixture.runtime.inner, TERMINAL_ID);
        assert!(bridge.is_some());
        let sink = Arc::new(super::super::tests::RecordingRuntimeSink {
            events: parking_lot::Mutex::new(Vec::new()),
        });
        set_host_runtime_event_sink(sink.clone());

        // A renderer can re-register after tab selection or resume, after the
        // original Attached event has already been delivered to its
        // predecessor. A reattach would block here on an unanswered RPC.
        tokio::time::timeout(
            CORE_TEST_TIMEOUT,
            fixture
                .runtime
                .open_terminal(TERMINAL_ID.into(), 80, 24, 8, 16),
        )
        .await??;

        clear_host_runtime_event_sink();
        assert_eq!(
            live_terminal_bridge_id(&fixture.runtime.inner, TERMINAL_ID),
            bridge
        );
        assert!(sink.events.lock().iter().any(|event| matches!(event,
            HostRuntimeEvent::TerminalStateChanged {
                terminal_id, state: HostTerminalState::Attached, retrying: false, ..
            } if terminal_id == TERMINAL_ID
        )));
        core.expect_channel_frame(channel, herdr_protocol::hc::wire::Kind::Focus)
            .await?;
        assert!(fixture.ssh.ssh.is_alive());
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

#[test]
fn rejected_terminal_attachments_exhaust_recovery_without_reconnecting_forever() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-rejected-terminal-retry-budget").await?;
        let (mut core, mut channel) = fixture.attached(None).await?;
        let attempt =
            |inner: &RuntimeInner| inner.state.lock().terminals[TERMINAL_ID].reconnect_attempt;
        for expected in 1..=MAX_RECONNECT_ATTEMPTS {
            // The core closes the attachment after the client committed it;
            // recovery reattaches over the same core and SSH connection.
            core.send(channel, herdr_protocol::hc::wire::Kind::Close, Vec::new())
                .await?;
            let id = tokio::time::timeout(Duration::from_secs(20), core.expect_attach()).await??;
            channel = core.attach(id).await?;
            fixture
                .wait_until(|inner| live_terminal_bridge_id(inner, TERMINAL_ID).is_some())
                .await?;
            assert_eq!(attempt(&fixture.runtime.inner), expected);
            assert!(fixture.ssh.ssh.is_alive());
        }
        core.send(channel, herdr_protocol::hc::wire::Kind::Close, Vec::new())
            .await?;
        fixture
            .wait_until(|inner| {
                inner.state.lock().terminals[TERMINAL_ID].state == HostTerminalState::Failed
                    && !inner.state.lock().terminals[TERMINAL_ID].retry_running
            })
            .await?;
        assert!(!fixture.runtime.has_terminal(TERMINAL_ID.into()));
        assert!(
            core.frames.is_empty(),
            "rejected attachments must have a bounded retry budget"
        );
        assert_eq!(fixture.runtime.inner.state.lock().generation, 1);
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

#[test]
fn terminal_output_resets_recovery_budget_only_for_the_current_bridge() -> TestResult {
    use herdr_protocol::hc::wire::Kind;
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-output-budget").await?;
        let (mut core, channel) = fixture.attached(None).await?;
        let inner = &fixture.runtime.inner;
        let old_bridge = live_terminal_bridge_id(inner, TERMINAL_ID).ok_or("no live bridge")?;
        core.send(channel, Kind::Close, Vec::new()).await?;
        let id = tokio::time::timeout(CORE_TEST_TIMEOUT, core.expect_attach()).await??;
        let channel = core.attach(id).await?;
        fixture
            .wait_until(|inner| live_terminal_bridge_id(inner, TERMINAL_ID).is_some())
            .await?;
        let attempt =
            |inner: &RuntimeInner| inner.state.lock().terminals[TERMINAL_ID].reconnect_attempt;
        assert_eq!(attempt(inner), 1);
        crate::host_runtime::terminal_bridge_received_output(&inner.id, TERMINAL_ID, old_bridge);
        assert_eq!(attempt(inner), 1);
        core.send(channel, Kind::Data, b"prompt".to_vec()).await?;
        fixture.wait_until(|inner| attempt(inner) == 0).await?;
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

/// Closes the committed attachment from inside the `Attached` callback, the
/// earliest point at which a channel or input failure can be observed.
struct CloseOnAttach {
    runtime: std::sync::Weak<RuntimeInner>,
    closed: std::sync::atomic::AtomicBool,
}

impl crate::host_runtime::HostRuntimeEventSink for CloseOnAttach {
    fn event(&self, event: HostRuntimeEvent) {
        if let HostRuntimeEvent::TerminalStateChanged {
            runtime_id,
            terminal_id,
            state: HostTerminalState::Attached,
            ..
        } = event
            && let Some(inner) = self.runtime.upgrade()
            && inner.id == runtime_id
            && !self.closed.swap(true, std::sync::atomic::Ordering::SeqCst)
        {
            // The bridge is committed, but the opening worker has not yet
            // returned to its caller.
            schedule_terminal_retry(
                inner,
                terminal_id,
                None,
                "channel closed just after attach".to_owned(),
            );
        }
    }
}

#[test]
fn terminal_close_during_attached_callback_keeps_a_recovery_worker() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-attach-close-race").await?;
        set_host_runtime_event_sink(Arc::new(CloseOnAttach {
            runtime: Arc::downgrade(&fixture.runtime.inner),
            closed: std::sync::atomic::AtomicBool::new(false),
        }));
        let opening = fixture.open();
        let mut core = FakeCore::accept(&fixture.listener).await?;
        let id = core.expect_attach().await?;
        let first = core.attach(id).await?;
        let opened = tokio::time::timeout(CORE_TEST_TIMEOUT, opening).await?;
        // The callback's retry released the first attachment and must have
        // found no worker to defer to: a fresh attach arrives on the same core.
        let restored = tokio::time::timeout(CORE_TEST_TIMEOUT, core.expect_attach()).await;
        clear_host_runtime_event_sink();
        let restored =
            restored.map_err(|_| "a close after attach must not lose its recovery worker")??;
        let second = core.attach(restored).await?;
        assert_ne!(first, second);
        fixture
            .wait_until(|inner| live_terminal_bridge_id(inner, TERMINAL_ID).is_some())
            .await?;
        assert!(opened.is_ok(), "{opened:?}");
        assert!(fixture.ssh.ssh.is_alive());
        assert_eq!(fixture.runtime.inner.state.lock().generation, 1);
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

#[test]
fn renderer_detach_cancels_input_during_handshake_without_closing_terminal() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-detach-handshake").await?;
        fixture
            .runtime
            .bind_terminal_renderer(TERMINAL_ID.into(), "r".into(), false);
        fixture.runtime.update_terminal_renderer(
            TERMINAL_ID.into(),
            "r".into(),
            true,
            true,
            HostTerminalGeometry::normalized(80, 24, 8, 16),
            None,
        );
        let permit = fixture
            .runtime
            .reserve_terminal_input(TERMINAL_ID.into(), "r".into())?;
        // Preparing input with no bridge opens the terminal.
        let pending = {
            let permit = permit.clone();
            tokio::spawn(async move { permit.prepare().await })
        };
        let stream =
            tokio::time::timeout(CORE_TEST_TIMEOUT, FakeCore::hello(&fixture.listener)).await??;
        // The renderer leaves while the core handshake is still unanswered.
        fixture
            .runtime
            .detach_terminal_renderer(TERMINAL_ID.into(), "r".into());
        let prepared = tokio::time::timeout(CORE_TEST_TIMEOUT, pending).await??;
        assert!(
            matches!(prepared, Err(HostRuntimeError::StaleOperation(_))),
            "{prepared:?}"
        );
        assert!(permit.write("obsolete".into()).await.is_err());
        permit.finish();

        // The open itself is not the renderer's to cancel: it still attaches.
        let mut core = FakeCore::welcome(stream).await?;
        let id = tokio::time::timeout(CORE_TEST_TIMEOUT, core.expect_attach()).await??;
        let channel = core.attach(id).await?;
        fixture
            .wait_until(|inner| live_terminal_bridge_id(inner, TERMINAL_ID).is_some())
            .await?;
        assert!(fixture.runtime.has_terminal(TERMINAL_ID.into()));
        core.expect_channel_frame(channel, herdr_protocol::hc::wire::Kind::Focus)
            .await?;
        assert!(
            !core
                .channel_frames
                .iter()
                .any(|frame| frame.channel == channel
                    && frame.kind == herdr_protocol::hc::wire::Kind::Data),
            "cancelled input must never reach the terminal"
        );
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

impl FakeCore {
    /// The next frame the client sends on `channel`, skipping other channels.
    async fn next_channel_frame(
        &mut self,
        channel: u32,
    ) -> TestResult<herdr_protocol::hc::wire::Frame> {
        loop {
            if let Some(index) = self
                .channel_frames
                .iter()
                .position(|frame| frame.channel == channel)
            {
                return Ok(self.channel_frames.remove(index));
            }
            let frame = tokio::time::timeout(CORE_TEST_TIMEOUT, self.frame()).await??;
            assert_ne!(
                frame.channel, 0,
                "unexpected RPC while waiting for a stream frame"
            );
            self.channel_frames.push(frame);
        }
    }

    /// Assert the next frames on `channel` resize to `columns` x `rows`.
    async fn expect_resize(
        &mut self,
        channel: u32,
        columns: u16,
        rows: u16,
    ) -> TestResult<serde_json::Value> {
        let resize = self.next_channel_frame(channel).await?;
        assert_eq!(resize.kind, herdr_protocol::hc::wire::Kind::Resize);
        let mut expected = columns.to_le_bytes().to_vec();
        expected.extend(rows.to_le_bytes());
        assert_eq!(resize.payload, expected);
        // Cell metrics travel with every resize.
        self.facts(channel).await
    }

    async fn facts(&mut self, channel: u32) -> TestResult<serde_json::Value> {
        let facts = self.next_channel_frame(channel).await?;
        assert_eq!(facts.kind, herdr_protocol::hc::wire::Kind::Facts);
        Ok(serde_json::from_slice(&facts.payload)?)
    }

    async fn expect_input(&mut self, channel: u32, text: &[u8]) -> TestResult {
        let input = self.next_channel_frame(channel).await?;
        assert_eq!(input.kind, herdr_protocol::hc::wire::Kind::Data);
        assert_eq!(input.payload, text);
        Ok(())
    }
}

#[test]
fn core_viewer_colors_follow_attach_live_changes_resize_and_recovery() -> TestResult {
    use herdr_protocol::hc::wire::Kind;
    use serde_json::json;
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-viewer-colors").await?;
        let runtime = &fixture.runtime;
        runtime.bind_terminal_renderer(TERMINAL_ID.into(), "r".into(), false);
        let update = |renderer: &str, bg: &str, fg: &str, cursor: &str| {
            runtime.update_terminal_renderer(
                TERMINAL_ID.into(),
                renderer.into(),
                true,
                true,
                HostTerminalGeometry::normalized(80, 24, 8, 16),
                Some(crate::HostTerminalColors {
                    bg: bg.into(),
                    fg: fg.into(),
                    cursor: cursor.into(),
                }),
            );
        };
        update("r", "#010203", "#abcDEF", "#112233");
        let opening = fixture.open();
        let mut core = FakeCore::accept(&fixture.listener).await?;
        let (id, params) = core.request("terminal.attach").await?;
        assert_eq!(
            params["display"],
            json!({
                "cell": [8,16], "bg":"#010203", "fg":"#abcdef", "cursor":"#112233"
            })
        );

        // The theme changed before the first attach reply arrived.
        update("r", "#fefefe", "#123456", "#445566");
        let channel = core.attach(id).await?;
        tokio::time::timeout(CORE_TEST_TIMEOUT, opening).await???;
        assert_eq!(core.next_channel_frame(channel).await?.kind, Kind::Focus);
        assert_eq!(
            core.facts(channel).await?,
            json!({
                "cell":[8,16], "bg":"#fefefe", "fg":"#123456", "cursor":"#445566"
            })
        );

        // A live change must produce exactly one Facts, without a Resize.
        update("r", "#020304", "#789abc", "#778899");
        update("r", "#020304", "#789abc", "#778899");
        update("old", "#111111", "#222222", "#333333");
        update("r", "#00000080", "#222222", "#333333");
        runtime.resize_terminal(TERMINAL_ID.into(), 90, 30, 9, 18, false)?;
        let mut expected = json!({
            "cell":[8,16], "bg":"#020304", "fg":"#789abc", "cursor":"#778899"
        });
        assert_eq!(core.facts(channel).await?, expected);
        expected["cell"] = json!([9, 18]);
        assert_eq!(core.expect_resize(channel, 90, 30).await?, expected);

        core.send(channel, Kind::Close, Vec::new()).await?;
        let (id, params) =
            tokio::time::timeout(CORE_TEST_TIMEOUT, core.request("terminal.attach")).await??;
        assert_eq!(params["display"], expected);
        let restored = core.attach(id).await?;
        core.expect_channel_frame(restored, Kind::Focus).await?;
        runtime.disconnect().await?;
        Ok(())
    })
}

/// No connection attempt may start while admission is withheld. This is a
/// negative observation, so it can only be bounded, never awaited.
async fn assert_no_core_connection(listener: &tokio::net::UnixListener) {
    assert!(
        tokio::time::timeout(Duration::from_millis(100), listener.accept())
            .await
            .is_err(),
        "terminal opened before input admission allowed it"
    );
}

#[test]
fn input_waits_for_readiness_and_foreground_and_uses_geometry_measured_during_open() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-input-facts").await?;
        let runtime = &fixture.runtime;
        runtime.bind_terminal_renderer(TERMINAL_ID.into(), "r".into(), false);
        // Foreground but not yet ready.
        runtime.update_terminal_renderer(
            TERMINAL_ID.into(),
            "r".into(),
            false,
            true,
            HostTerminalGeometry::normalized(80, 24, 8, 16),
            None,
        );
        let permit = runtime.reserve_terminal_input(TERMINAL_ID.into(), "r".into())?;
        let pending = {
            let permit = permit.clone();
            tokio::spawn(async move { permit.prepare().await })
        };
        assert_no_core_connection(&fixture.listener).await;
        // Ready but in the background.
        runtime.update_terminal_renderer(
            TERMINAL_ID.into(),
            "r".into(),
            true,
            false,
            HostTerminalGeometry::normalized(100, 24, 8, 16),
            None,
        );
        assert_no_core_connection(&fixture.listener).await;
        // Ready and foreground, while the initial host connection is still connecting.
        runtime.inner.state.lock().connection = HostConnectionState::Connecting;
        runtime.update_terminal_renderer(
            TERMINAL_ID.into(),
            "r".into(),
            true,
            true,
            HostTerminalGeometry::normalized(100, 24, 8, 16),
            None,
        );
        assert_no_core_connection(&fixture.listener).await;
        assert!(!pending.is_finished());

        runtime.inner.state.lock().connection = HostConnectionState::Connected;
        crate::host_runtime::publish_lifecycle_status(&runtime.inner);
        let stream =
            tokio::time::timeout(CORE_TEST_TIMEOUT, FakeCore::hello(&fixture.listener)).await??;
        // The renderer is measured again while the attach is in flight.
        runtime.update_terminal_renderer(
            TERMINAL_ID.into(),
            "r".into(),
            true,
            true,
            HostTerminalGeometry::normalized(120, 32, 9, 18),
            None,
        );
        let mut core = FakeCore::welcome(stream).await?;
        let (id, params) =
            tokio::time::timeout(CORE_TEST_TIMEOUT, core.request("terminal.attach")).await??;
        assert_eq!(params["terminal"], TERMINAL_ID);
        // The attach carries the geometry admission released it with.
        assert_eq!(
            (params["cols"].as_u64(), params["rows"].as_u64()),
            (Some(100), Some(24))
        );
        let channel = core.attach(id).await?;
        tokio::time::timeout(CORE_TEST_TIMEOUT, pending).await???;
        let focus = core.next_channel_frame(channel).await?;
        assert_eq!(focus.kind, herdr_protocol::hc::wire::Kind::Focus);
        // Preparation dispatched the newer measurement before any input.
        core.expect_resize(channel, 120, 32).await?;
        permit.write("fresh".into()).await?;
        core.expect_input(channel, b"fresh").await?;
        permit.finish();
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}

#[test]
fn input_queued_across_a_lost_bridge_is_written_in_order_after_reattach() -> TestResult {
    let _guard = super::super::tests::EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime()?.block_on(async {
        let fixture = CoreTerminalFixture::new("core-terminal-queued-input").await?;
        let runtime = &fixture.runtime;
        runtime.bind_terminal_renderer(TERMINAL_ID.into(), "renderer".into(), false);
        runtime.update_terminal_renderer(
            TERMINAL_ID.into(),
            "renderer".into(),
            true,
            true,
            HostTerminalGeometry::normalized(80, 24, 8, 16),
            None,
        );
        let (mut core, first) = fixture.attached(None).await?;

        let bridge =
            live_terminal_bridge_id(&runtime.inner, TERMINAL_ID).ok_or("no live bridge")?;
        assert!(crate::host_runtime::terminal_bridge_closed(
            &runtime.inner.id,
            TERMINAL_ID,
            bridge,
            "connection lost".to_owned(),
            false,
        ));
        let input = runtime.reserve_terminal_input(TERMINAL_ID.into(), "renderer".into())?;
        let later = runtime.reserve_terminal_input(TERMINAL_ID.into(), "renderer".into())?;
        let writer = tokio::spawn(async move {
            let result = input.write("first".into()).await;
            input.finish();
            result
        });
        let later_writer = tokio::spawn(async move {
            let result = later.write("later".into()).await;
            later.finish();
            result
        });
        let id = tokio::time::timeout(CORE_TEST_TIMEOUT, core.expect_attach()).await??;
        let second = core.attach(id).await?;
        assert_ne!(first, second);
        let focus = core.next_channel_frame(second).await?;
        assert_eq!(focus.kind, herdr_protocol::hc::wire::Kind::Focus);
        core.expect_input(second, b"first").await?;
        core.expect_input(second, b"later").await?;
        tokio::time::timeout(CORE_TEST_TIMEOUT, writer).await???;
        tokio::time::timeout(CORE_TEST_TIMEOUT, later_writer).await???;
        assert!(
            runtime.inner.state.lock().terminal_admission[TERMINAL_ID]
                .pending
                .is_empty()
        );
        assert!(
            !core
                .channel_frames
                .iter()
                .any(|frame| frame.channel == second),
            "no frames beyond the two writes"
        );
        // Surface detachment invalidates input without closing the bridge.
        runtime.detach_terminal_renderer(TERMINAL_ID.into(), "renderer".into());
        assert!(runtime.has_terminal(TERMINAL_ID.into()));
        fixture.runtime.disconnect().await?;
        Ok(())
    })
}
