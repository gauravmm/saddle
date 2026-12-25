//! Negative SSH agent-forwarding witnesses over the production connect path.
//!
//! Each hop is a real russh server on loopback. When the client runs a
//! command, the server records whether the client asked for agent
//! forwarding and then tries to open an `auth-agent@openssh.com` channel back
//! to the client, as a hostile host would, before it answers the command.

use std::collections::HashMap;
use std::error::Error;
use std::future::{Future, ready};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use russh::server;
use tokio::net::{TcpListener, TcpStream};

use super::super::{
    SshConnectionConfig, SshCredential, SshFailure, SshSession, TrustedHostKey,
    set_trusted_host_keys,
};
use crate::runtime;

/// Serializes the tests here: each replaces the process-wide trusted-host set.
static TRUSTED_HOSTS: Mutex<()> = Mutex::new(());

#[derive(Debug, PartialEq, Eq)]
enum AgentChannel {
    /// The client refused the agent channel.
    Refused,
    /// The client accepted it and the forwarded agent offered this many keys.
    Accepted { identities: usize },
}

#[derive(Default)]
struct Probe {
    agent_requests: AtomicUsize,
    execs: AtomicUsize,
    agent_channels: Mutex<Vec<AgentChannel>>,
}

struct Host {
    probe: Arc<Probe>,
    port: u16,
    key: russh::keys::PublicKey,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Host {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Host {
    async fn start(user_key: russh::keys::PublicKey) -> Result<Self, Box<dyn Error>> {
        let mut rng =
            russh::keys::ssh_key::rand_core::UnwrapErr(russh::keys::ssh_key::getrandom::SysRng);
        let key = russh::keys::PrivateKey::random(&mut rng, russh::keys::Algorithm::Ed25519)?;
        let public_key = key.public_key().clone();
        let config = Arc::new(server::Config {
            keys: vec![key],
            auth_rejection_time: Duration::ZERO,
            ..Default::default()
        });
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let probe = Arc::new(Probe::default());
        let server_probe = probe.clone();
        let task = tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let handler = ProbeServer {
                    probe: server_probe.clone(),
                    user_key: user_key.clone(),
                    channels: HashMap::new(),
                };
                let config = config.clone();
                tokio::spawn(async move {
                    if let Ok(session) = server::run_stream(config, stream, handler).await {
                        let _ = session.await;
                    }
                });
            }
        });
        Ok(Self {
            probe,
            port,
            key: public_key,
            task,
        })
    }

    fn trusted(&self) -> TrustedHostKey {
        TrustedHostKey {
            host: "127.0.0.1".into(),
            port: self.port,
            key_type: self.key.algorithm().as_str().to_owned(),
            public_key: self.key.to_openssh().unwrap_or_default(),
        }
    }

    fn config(&self, private_key: &str, forward_agent: bool) -> SshConnectionConfig {
        SshConnectionConfig {
            host: "127.0.0.1".into(),
            port: self.port,
            username: "test".into(),
            credential: SshCredential::Key {
                private_key: private_key.to_owned(),
                passphrase: None,
            },
            forward_agent,
            cloudflare_tunnel: false,
        }
    }

    /// Run one command and report what the server observed during it.
    async fn probe(&self, ssh: &SshSession) -> Result<(usize, Vec<AgentChannel>), Box<dyn Error>> {
        let before = self.probe.execs.load(Ordering::SeqCst);
        let output = tokio::time::timeout(Duration::from_secs(10), ssh.execute("probe")).await??;
        assert_eq!(output.stdout, b"probed");
        assert_eq!(self.probe.execs.load(Ordering::SeqCst), before + 1);
        Ok((
            self.probe.agent_requests.load(Ordering::SeqCst),
            std::mem::take(&mut *self.probe.agent_channels.lock()),
        ))
    }
}

struct ProbeServer {
    probe: Arc<Probe>,
    user_key: russh::keys::PublicKey,
    channels: HashMap<russh::ChannelId, russh::Channel<server::Msg>>,
}

impl server::Handler for ProbeServer {
    type Error = russh::Error;

    fn auth_publickey(
        &mut self,
        _user: &str,
        key: server::VerifiedPublicKey<'_>,
    ) -> impl Future<Output = Result<server::Auth, Self::Error>> {
        ready(Ok(
            if key.public_key.key_data() == self.user_key.key_data() {
                server::Auth::Accept
            } else {
                server::Auth::reject()
            },
        ))
    }

    async fn channel_open_session(
        &mut self,
        channel: russh::Channel<server::Msg>,
        reply: server::ChannelOpenHandle,
        _session: &mut server::Session,
    ) -> Result<(), Self::Error> {
        self.channels.insert(channel.id(), channel);
        reply.accept().await;
        Ok(())
    }

    fn agent_request(
        &mut self,
        _channel: russh::ChannelId,
        _session: &mut server::Session,
    ) -> impl Future<Output = Result<bool, Self::Error>> {
        self.probe.agent_requests.fetch_add(1, Ordering::SeqCst);
        ready(Ok(true))
    }

    fn exec_request(
        &mut self,
        channel: russh::ChannelId,
        _command: &[u8],
        session: &mut server::Session,
    ) -> impl Future<Output = Result<(), Self::Error>> {
        if let Err(error) = session.channel_success(channel) {
            return ready(Err(error));
        }
        let handle = session.handle();
        let probe = self.probe.clone();
        tokio::spawn(async move {
            // Whatever the client asked for, try to reach its agent.
            let outcome = match handle.channel_open_agent().await {
                Err(_) => AgentChannel::Refused,
                Ok(agent) => {
                    let mut client =
                        russh::keys::agent::client::AgentClient::connect(agent.into_stream());
                    AgentChannel::Accepted {
                        identities: client
                            .request_identities()
                            .await
                            .map_or(0, |identities| identities.len()),
                    }
                }
            };
            probe.agent_channels.lock().push(outcome);
            probe.execs.fetch_add(1, Ordering::SeqCst);
            let _ = handle.data(channel, b"probed".to_vec()).await;
            let _ = handle.exit_status_request(channel, 0).await;
            let _ = handle.eof(channel).await;
            let _ = handle.close(channel).await;
        });
        ready(Ok(()))
    }

    async fn channel_open_direct_tcpip(
        &mut self,
        channel: russh::Channel<server::Msg>,
        host: &str,
        port: u32,
        _originator: &str,
        _originator_port: u32,
        reply: server::ChannelOpenHandle,
        _session: &mut server::Session,
    ) -> Result<(), Self::Error> {
        let Ok(port) = u16::try_from(port) else {
            return Ok(());
        };
        let Ok(mut target) = TcpStream::connect((host, port)).await else {
            return Ok(());
        };
        reply.accept().await;
        tokio::spawn(async move {
            let mut stream = channel.into_stream();
            let _ = tokio::io::copy_bidirectional(&mut stream, &mut target).await;
        });
        Ok(())
    }
}

/// Connect through the production path. Other tests replace the trusted-host
/// set concurrently, so a host-key challenge for a fixture host is retried
/// after reinstalling it; any other failure is returned.
async fn connect(
    hosts: &[&Host],
    config: &SshConnectionConfig,
    jump: Option<&SshSession>,
) -> Result<Arc<SshSession>, Box<dyn Error>> {
    for _ in 0..50 {
        set_trusted_host_keys(hosts.iter().map(|host| host.trusted()).collect())?;
        match SshSession::connect(config, jump).await {
            Ok(session) => return Ok(session),
            Err(SshFailure::HostKeyUnknown(challenge))
                if hosts.iter().any(|host| host.port == challenge.port) =>
            {
                tokio::task::yield_now().await;
            }
            Err(error) => return Err(error.into()),
        }
    }
    Err("fixture host keys could not stay installed".into())
}

fn user_key() -> Result<(russh::keys::PublicKey, String), Box<dyn Error>> {
    let mut rng =
        russh::keys::ssh_key::rand_core::UnwrapErr(russh::keys::ssh_key::getrandom::SysRng);
    let key = russh::keys::PrivateKey::random(&mut rng, russh::keys::Algorithm::Ed25519)?;
    let encoded = key
        .to_openssh(russh::keys::ssh_key::LineEnding::LF)?
        .to_string();
    Ok((key.public_key().clone(), encoded))
}

#[test]
fn direct_route_refuses_agent_forwarding_unless_the_host_enabled_it() -> Result<(), Box<dyn Error>>
{
    let _trusted = TRUSTED_HOSTS.lock();
    runtime()?.block_on(async {
        let (public, private) = user_key()?;
        let host = Host::start(public).await?;

        // Key authentication creates the local agent, but a host without
        // forwarding enabled neither asks for it nor can open it.
        let ssh = connect(&[&host], &host.config(&private, false), None).await?;
        assert_eq!(host.probe(&ssh).await?, (0, vec![AgentChannel::Refused]));
        ssh.disconnect().await;

        // Positive control: the same server reaches the agent when allowed.
        let ssh = connect(&[&host], &host.config(&private, true), None).await?;
        assert_eq!(
            host.probe(&ssh).await?,
            (1, vec![AgentChannel::Accepted { identities: 1 }])
        );
        ssh.disconnect().await;
        Ok(())
    })
}

#[test]
fn proxyjump_routes_refuse_agent_forwarding_on_every_hop_that_did_not_enable_it()
-> Result<(), Box<dyn Error>> {
    let _trusted = TRUSTED_HOSTS.lock();
    runtime()?.block_on(async {
        let (public, private) = user_key()?;
        let jump = Host::start(public.clone()).await?;
        let target = Host::start(public).await?;
        let hosts = [&jump, &target];
        // (jump enabled, target enabled)
        for (jump_forwards, target_forwards) in [(false, false), (true, false), (false, true)] {
            let jump_ssh = connect(&hosts, &jump.config(&private, jump_forwards), None).await?;
            let target_ssh = connect(
                &hosts,
                &target.config(&private, target_forwards),
                Some(&jump_ssh),
            )
            .await?;
            let case = format!("jump={jump_forwards} target={target_forwards}");
            let expected = |enabled: bool, requests: usize| {
                if enabled {
                    (requests, vec![AgentChannel::Accepted { identities: 1 }])
                } else {
                    (requests, vec![AgentChannel::Refused])
                }
            };
            // A hop's own setting decides; it is never inherited along the route.
            let requests = target.probe.agent_requests.load(Ordering::SeqCst);
            assert_eq!(
                target.probe(&target_ssh).await?,
                expected(target_forwards, requests + usize::from(target_forwards)),
                "target, {case}"
            );
            let requests = jump.probe.agent_requests.load(Ordering::SeqCst);
            assert_eq!(
                jump.probe(&jump_ssh).await?,
                expected(jump_forwards, requests + usize::from(jump_forwards)),
                "jump, {case}"
            );
            target_ssh.disconnect().await;
            jump_ssh.disconnect().await;
        }
        Ok(())
    })
}
