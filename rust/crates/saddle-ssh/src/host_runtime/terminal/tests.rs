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
        );
        let first = runtime.reserve_terminal_input(TERMINAL_ID.into(), "r".into(), true)?;
        let second = runtime.reserve_terminal_input(TERMINAL_ID.into(), "r".into(), true)?;
        assert!(
            runtime
                .open_terminal(TERMINAL_ID.into(), true, 80, 24, 8, 16)
                .await
                .is_err()
        );
        let state = inner.state.lock().terminals[TERMINAL_ID].clone();
        assert_eq!(
            runtime
                .terminal_admission(TERMINAL_ID.into())
                .unwrap()
                .pending_inputs,
            0
        );
        assert!(first.prepare().await.is_err());
        assert!(second.prepare().await.is_err());
        first.finish();
        second.finish();
        let retried = tokio::time::timeout(
            Duration::from_secs(20),
            runtime.open_terminal(TERMINAL_ID.into(), true, 80, 24, 8, 16),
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
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        let (stream, _) = listener.accept().await?;
        let mut reader = tokio::io::BufReader::new(stream);
        let mut hello = String::new();
        reader.read_line(&mut hello).await?;
        assert!(hello.contains("\"method\":\"hello\""), "{hello}");
        let mut stream = reader.into_inner();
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
                .open_terminal(TERMINAL_ID.into(), true, 80, 24, 8, 16)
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
                .open_terminal(TERMINAL_ID.into(), true, 80, 24, 8, 16),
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
