//! Published Cloudflare Tunnel SSH over a single, unauthenticated WSS upgrade.
use std::{
    io,
    pin::Pin,
    task::{Context, Poll, ready},
    time::Duration,
};

use futures::{SinkExt, StreamExt};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio_tungstenite::{
    WebSocketStream, connect_async_with_config,
    tungstenite::{Bytes, Error, Message, protocol::WebSocketConfig},
};

pub(crate) fn valid_hostname(host: &str) -> bool {
    host.len() <= 253
        && host
            .rsplit_once('.')
            .is_some_and(|(_, last)| last.starts_with(|c: char| c.is_ascii_alphabetic()))
        && host.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

const WRITE_CHUNK: usize = 32 * 1024;

fn config() -> WebSocketConfig {
    WebSocketConfig::default()
        // russh writes its identification string and immediately waits for a reply.
        .write_buffer_size(0)
        .max_write_buffer_size(2 * WRITE_CHUNK)
        .max_frame_size(Some(1024 * 1024))
        .max_message_size(Some(1024 * 1024))
}

pub(super) enum DialError {
    AccessRefused(String),
    Transport(String),
}

pub(super) async fn dial(
    host: &str,
) -> Result<impl AsyncRead + AsyncWrite + Unpin + Send + 'static, DialError> {
    if !valid_hostname(host) {
        return Err(DialError::Transport(
            "Cloudflare Tunnel requires a DNS hostname without a scheme, port or path".into(),
        ));
    }
    // One upgrade only. Never follow a redirect to an Access login page or a different host.
    let connect = connect_async_with_config(format!("wss://{host}/"), Some(config()), true);
    let (socket, _) = tokio::time::timeout(Duration::from_secs(15), connect)
        .await
        .map_err(|_| {
            DialError::Transport("Cloudflare Tunnel connection timed out on port 443".into())
        })?
        .map_err(|error| dial_error(&error))?;
    Ok(Tunnel::new(socket))
}

fn dial_error(error: &Error) -> DialError {
    if let Error::Http(response) = error {
        // Response headers and body can contain Access login tokens.
        let status = response.status();
        if status.is_redirection() || matches!(status.as_u16(), 401 | 403) {
            return DialError::AccessRefused(format!(
                "Cloudflare Tunnel refused the WebSocket upgrade (HTTP {status}). Cloudflare Access login and redirects are unsupported."
            ));
        }
        return DialError::Transport(format!(
            "Cloudflare Tunnel upgrade failed (HTTP {status}). Check the published SSH route and origin."
        ));
    }
    match error {
        Error::Io(_) | Error::Tls(_) => DialError::Transport(format!(
            "Cloudflare Tunnel connection to port 443 failed: {error}"
        )),
        _ => DialError::Transport(
            "Cloudflare Tunnel WebSocket upgrade failed. Check the published SSH route.".into(),
        ),
    }
}

// Owning the socket directly ties cancellation to russh's stream lifetime.
// Keep at most one partial incoming message and let the sink apply backpressure.
struct Tunnel<S> {
    socket: WebSocketStream<S>,
    remaining: Bytes,
    closed: bool,
    first_read: bool,
}

impl<S> Tunnel<S> {
    fn new(socket: WebSocketStream<S>) -> Self {
        Self {
            socket,
            remaining: Bytes::new(),
            closed: false,
            first_read: true,
        }
    }
}

impl<S: AsyncRead + AsyncWrite + Unpin> AsyncRead for Tunnel<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        // Even with eager writes the ID may still be queued behind a blocked TLS
        // socket. After identification, keep both directions independent.
        if self.first_read && buf.remaining() > 0 {
            ready!(self.as_mut().poll_flush(cx))?;
            self.first_read = false;
        }
        while self.remaining.is_empty() && buf.remaining() > 0 {
            if self.closed {
                return self.socket.poll_flush_unpin(cx).map_err(io::Error::other);
            }
            match ready!(self.socket.poll_next_unpin(cx))
                .transpose()
                .map_err(io::Error::other)?
            {
                Some(Message::Binary(bytes)) => self.remaining = bytes,
                // Polling again drives tungstenite's automatic pong.
                Some(Message::Ping(_) | Message::Pong(_)) => {}
                Some(Message::Close(_)) => self.closed = true,
                None => return Poll::Ready(Ok(())),
                Some(Message::Text(_) | Message::Frame(_)) => {
                    return Poll::Ready(Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "Expected binary Cloudflare Tunnel traffic",
                    )));
                }
            }
        }
        let count = buf.remaining().min(self.remaining.len());
        buf.put_slice(&self.remaining.split_to(count));
        Poll::Ready(Ok(()))
    }
}

impl<S: AsyncRead + AsyncWrite + Unpin> AsyncWrite for Tunnel<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        if buf.is_empty() {
            return Poll::Ready(Ok(0));
        }
        ready!(self.socket.poll_ready_unpin(cx)).map_err(io::Error::other)?;
        let count = buf.len().min(WRITE_CHUNK);
        self.socket
            .start_send_unpin(Message::binary(buf[..count].to_vec()))
            .map_err(io::Error::other)?;
        Poll::Ready(Ok(count))
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.socket.poll_flush_unpin(cx).map_err(io::Error::other)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.socket.poll_close_unpin(cx).map_err(io::Error::other)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream, duplex};
    use tokio_tungstenite::tungstenite::{http::Response, protocol::Role};

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    async fn pair() -> (Tunnel<DuplexStream>, WebSocketStream<DuplexStream>) {
        let (a, b) = duplex(256);
        let client = WebSocketStream::from_raw_socket(a, Role::Client, Some(config())).await;
        let peer = WebSocketStream::from_raw_socket(b, Role::Server, None).await;
        (Tunnel::new(client), peer)
    }

    #[tokio::test]
    async fn ssh_banner_and_binary_stream_survive_control_messages_and_short_reads() -> TestResult {
        let (mut tunnel, mut peer) = pair().await;
        tokio::time::timeout(Duration::from_secs(3), async {
            tunnel.write_all(b"SSH-2.0-test\r\n").await?;
            assert_eq!(
                peer.next().await.transpose()?,
                Some(Message::binary(b"SSH-2.0-test\r\n".as_slice()))
            );
            peer.send(Message::binary(vec![])).await?;
            peer.send(Message::binary(vec![0, 255, 1])).await?;
            peer.send(Message::Ping(Bytes::from_static(b"ping")))
                .await?;
            peer.send(Message::binary(vec![2])).await?;
            peer.close(None).await?;
            let mut bytes = [0; 4];
            tunnel.read_exact(&mut bytes[..1]).await?;
            tunnel.read_exact(&mut bytes[1..]).await?;
            assert_eq!(bytes, [0, 255, 1, 2]);
            assert_eq!(
                peer.next().await.transpose()?,
                Some(Message::Pong(Bytes::from_static(b"ping")))
            );
            assert_eq!(tunnel.read(&mut bytes).await?, 0);
            assert_eq!(peer.next().await.transpose()?, Some(Message::Close(None)));
            TestResult::Ok(())
        })
        .await?
    }

    #[tokio::test]
    async fn blocked_sender_still_reads_and_drop_releases_socket() -> TestResult {
        let (mut tunnel, mut peer) = pair().await;
        // A masked frame larger than the duplex capacity needs a flush on read.
        let banner = vec![b'a'; 254];
        tunnel.write_all(&banner).await?;
        tokio::time::timeout(Duration::from_secs(2), async {
            let (byte, sent) = tokio::join!(tunnel.read_u8(), async {
                assert_eq!(
                    peer.next().await.transpose()?,
                    Some(Message::binary(banner))
                );
                peer.send(Message::binary(vec![42])).await
            });
            sent?;
            assert_eq!(byte?, 42);
            TestResult::Ok(())
        })
        .await??;
        let large = vec![1; 512 * 1024];
        assert!(futures::poll!(Box::pin(tunnel.write_all(&large))).is_pending());
        peer.send(Message::text("unexpected")).await?;
        let error = tunnel.read_u8().await;
        assert!(matches!(error, Err(e) if e.kind() == io::ErrorKind::InvalidData));
        drop(tunnel);
        let mut buffered = Vec::new();
        tokio::time::timeout(
            Duration::from_secs(1),
            peer.get_mut().read_to_end(&mut buffered),
        )
        .await??;
        assert!(!buffered.is_empty());
        Ok(())
    }

    #[test]
    fn access_redirect_does_not_disclose_location_or_body() -> TestResult {
        let response = Response::builder()
            .status(302)
            .header("Location", "https://example.org/login?token=private")
            .body(Some(b"private".to_vec()))?;
        let DialError::AccessRefused(message) = dial_error(&Error::Http(Box::new(response))) else {
            panic!("expected AccessRefused");
        };
        assert!(message.contains("302") && message.contains("Cloudflare Access"));
        assert!(!message.contains("private"));
        Ok(())
    }
}
