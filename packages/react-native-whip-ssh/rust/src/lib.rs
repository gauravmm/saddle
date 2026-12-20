//! Core SSH, Herdr, and host runtime for Saddle.

mod agent_sessions;
mod agent_transcript;
mod app_core;
mod app_database;
mod browser_library;
mod browser_search_history;
mod chat_capabilities;
mod chat_rows;
mod chat_search;
mod credential_transactions;
mod git_review;
mod git_summary;
mod github;
mod hc_transport;
mod herdr_api;
mod herdr_codec;
mod herdr_connection;
mod herdr_events;
mod herdr_selection;
mod herdr_terminal;
mod host_profiles;
mod host_runtime;
mod host_state;
mod markdown_images;
mod notification_crypto;
mod prepared_markdown;
mod public_keys;
mod remote_ops;
mod remote_preview;
mod rich_text_html;
mod secure_id;
mod ssh;
mod ssh_workflows;
mod syntax_highlighting;
mod terminal_delivery;
mod terminal_submissions;
#[cfg(test)]
mod test_allocations;
mod transcript_database;

pub use agent_sessions::*;
pub use agent_transcript::*;
pub use app_core::*;
pub use app_database::*;
pub use browser_library::*;
pub use browser_search_history::*;
pub use chat_rows::*;
pub use chat_search::*;
pub use credential_transactions::*;
pub use git_review::*;
pub use git_summary::*;
pub use github::*;
pub use herdr_api::*;
pub use herdr_events::*;
pub use herdr_terminal::*;
pub use host_profiles::*;
pub use host_runtime::*;
pub use host_state::*;
pub use markdown_images::*;
pub use prepared_markdown::*;
pub use public_keys::*;
pub use remote_ops::*;
pub use rich_text_html::*;
pub use secure_id::*;
pub use ssh_workflows::*;
pub use syntax_highlighting::*;
pub use terminal_delivery::*;
pub use terminal_submissions::*;
pub use transcript_database::{
    SavedAgentTranscript, agent_transcript_cache_size, clear_agent_transcript_cache,
    delete_agent_transcripts_for_host, list_saved_agent_transcripts, read_saved_agent_transcript,
};

use std::sync::OnceLock;

use tokio::runtime::Runtime;

uniffi::setup_scaffolding!();

static RUNTIME: OnceLock<Result<Runtime, String>> = OnceLock::new();

fn runtime() -> Result<&'static Runtime, String> {
    RUNTIME
        .get_or_init(|| Runtime::new().map_err(|error| error.to_string()))
        .as_ref()
        .map_err(Clone::clone)
}

fn lower_hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut encoded = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        encoded.push(char::from(DIGITS[usize::from(byte >> 4)]));
        encoded.push(char::from(DIGITS[usize::from(byte & 0x0f)]));
    }
    encoded
}

#[cfg(test)]
mod tests {
    use std::{
        future::Future,
        sync::Arc,
        task::{Context, Poll, Wake, Waker},
        thread,
    };

    use super::ssh;

    struct ThreadWaker(thread::Thread);

    impl Wake for ThreadWaker {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }

    fn block_on_without_tokio<F: Future>(future: F) -> F::Output {
        let waker = Waker::from(Arc::new(ThreadWaker(thread::current())));
        let mut context = Context::from_waker(&waker);
        let mut future = std::pin::pin!(future);
        loop {
            match future.as_mut().poll(&mut context) {
                Poll::Ready(output) => return output,
                Poll::Pending => thread::park(),
            }
        }
    }

    #[test]
    fn exported_ssh_future_uses_the_core_tokio_runtime() {
        let error = block_on_without_tokio(ssh::connect_ssh(
            "127.0.0.1".to_owned(),
            1,
            "test".to_owned(),
            ssh::SshAuthentication::Password {
                password: "test".to_owned(),
            },
            "direct-core-test".to_owned(),
            None,
        ))
        .unwrap_err();
        let message = error.to_string();

        assert!(!message.contains("no reactor running"), "{message}");
        assert!(!message.contains("SSH runtime task failed"), "{message}");
        assert!(!message.contains("native transport"), "{message}");
    }
}
