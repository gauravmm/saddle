//! Negative authorization and teardown witnesses for the token-protected
//! loopback preview server, over the in-process SSH/SFTP fixture.

use std::error::Error;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use super::super::{ReverseForwardFixture, sftp_file_servers};
use crate::runtime;

const SERVED: &[u8] = b"the one previewed file";
const TIMEOUT: Duration = Duration::from_secs(5);

struct Preview {
    fixture: ReverseForwardFixture,
    directory: tempfile::TempDir,
    served: String,
    port: u16,
    token: String,
}

impl Preview {
    async fn start() -> Result<Self, Box<dyn Error>> {
        let directory = tempfile::tempdir()?;
        let served = directory.path().join("served.txt");
        std::fs::write(&served, SERVED)?;
        std::fs::write(directory.path().join("secret.txt"), b"never previewed")?;
        let served = served.to_string_lossy().into_owned();
        let fixture = ReverseForwardFixture::new(true, Duration::ZERO).await?;
        let server = fixture.ssh.start_sftp_file_server(&served).await?;
        assert_eq!(server.token.len(), 32);
        Ok(Self {
            fixture,
            directory,
            served,
            port: server.local_port,
            token: server.token,
        })
    }

    async fn get(&self, target: &str) -> Result<String, Box<dyn Error>> {
        let mut stream = TcpStream::connect(("127.0.0.1", self.port)).await?;
        stream
            .write_all(format!("GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").as_bytes())
            .await?;
        let mut response = Vec::new();
        tokio::time::timeout(TIMEOUT, stream.read_to_end(&mut response)).await??;
        Ok(String::from_utf8_lossy(&response).into_owned())
    }

    fn registered(&self) -> bool {
        sftp_file_servers()
            .read()
            .keys()
            .any(|(_, port)| *port == self.port)
    }
}

#[test]
fn preview_server_rejects_missing_wrong_or_partial_tokens_and_serves_only_its_file()
-> Result<(), Box<dyn Error>> {
    runtime()?.block_on(async {
        let preview = Preview::start().await?;
        let token = &preview.token;
        let secret = preview.directory.path().join("secret.txt");
        let wrong = token
            .chars()
            .map(|c| if c == '0' { '1' } else { '0' })
            .collect::<String>();
        for target in [
            "/".to_owned(),
            "/served.txt".to_owned(),
            format!("/{wrong}/served.txt"),
            format!("/{token}"),
            format!("/{}/served.txt", &token[..31]),
            format!("/{token}0/served.txt"),
            format!("/{}/served.txt", token.to_ascii_uppercase()),
            format!("/prefix/{token}/served.txt"),
            format!("//{token}/served.txt"),
            format!("/%2F{token}/served.txt"),
        ] {
            let response = preview.get(&target).await?;
            assert!(
                response.starts_with("HTTP/1.1 404 Not Found\r\n"),
                "{target}: {response}"
            );
            assert!(!response.contains("the one previewed"), "{target}");
        }
        // A rejected request never reaches SFTP.
        assert_eq!(preview.fixture.sftp_opened(), Vec::<String>::new());
        assert_eq!(preview.fixture.sftp_bytes_read(), 0);

        // With the token, the URL path cannot select another remote file.
        for target in [
            format!("/{token}/served.txt"),
            format!("/{token}/../secret.txt"),
            format!("/{token}/{}", secret.display()),
            format!("/{token}/%2e%2e/secret.txt"),
        ] {
            let response = preview.get(&target).await?;
            assert!(
                response.starts_with("HTTP/1.1 200 OK\r\n"),
                "{target}: {response}"
            );
            assert!(
                response.ends_with("the one previewed file"),
                "{target}: {response}"
            );
        }
        let opened = preview.fixture.sftp_opened();
        assert!(!opened.is_empty());
        assert!(
            opened.iter().all(|path| *path == preview.served),
            "{opened:?}"
        );
        preview.fixture.ssh.close_sftp_file_server(preview.port);
        Ok(())
    })
}

#[test]
fn preview_server_serves_nothing_after_close() -> Result<(), Box<dyn Error>> {
    runtime()?.block_on(async {
        let preview = Preview::start().await?;
        assert!(
            preview
                .get(&format!("/{}/served.txt", preview.token))
                .await?
                .starts_with("HTTP/1.1 200 OK\r\n")
        );
        // A connection accepted before close, holding an incomplete request.
        let mut pending = TcpStream::connect(("127.0.0.1", preview.port)).await?;
        pending
            .write_all(format!("GET /{}/served.txt HTTP/1.1\r\n", preview.token).as_bytes())
            .await?;
        let read_before_close = preview.fixture.sftp_bytes_read();

        preview.fixture.ssh.close_sftp_file_server(preview.port);
        assert!(!preview.registered());
        // Wait for the listener itself to go away. Any connection that still
        // lands meanwhile must not be answered.
        tokio::time::timeout(TIMEOUT, async {
            loop {
                match TcpStream::connect(("127.0.0.1", preview.port)).await {
                    Err(_) => return Ok::<_, Box<dyn Error>>(()),
                    Ok(mut late) => {
                        let request = format!("GET /{}/served.txt HTTP/1.1\r\n\r\n", preview.token);
                        let _ = late.write_all(request.as_bytes()).await;
                        let mut response = Vec::new();
                        let _ = late.read_to_end(&mut response).await;
                        assert_eq!(String::from_utf8_lossy(&response), "", "served after close");
                        tokio::task::yield_now().await;
                    }
                }
            }
        })
        .await??;

        // Completing the earlier request yields nothing either.
        let _ = pending.write_all(b"Host: 127.0.0.1\r\n\r\n").await;
        let mut response = Vec::new();
        let _ = tokio::time::timeout(TIMEOUT, pending.read_to_end(&mut response)).await?;
        assert_eq!(
            String::from_utf8_lossy(&response),
            "",
            "in-flight request served after close"
        );
        assert_eq!(preview.fixture.sftp_bytes_read(), read_before_close);
        Ok(())
    })
}
