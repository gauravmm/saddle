//! Optional host Core push notification operations over the existing authenticated transport.
mod core;
use super::{HostConnectionState, HostRuntime, HostRuntimeError, current_ssh, event_sink};
use crate::{host_state::HostFreshness, remote_ops::shell_quote};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

// Allow time for host checks, setup and verification around the five-minute binary download.
const INSTALL_TIMEOUT: Duration = Duration::from_mins(7);
const RELEASE_PLATFORM_SCRIPT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../whip-notify/platform.sh"
));

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum InstallationStage {
    CheckingHost,
    CheckingRelease,
    Downloading,
    Enabling,
    Verifying,
    Complete,
}

#[derive(Debug)]
pub(super) struct PluginInstallation {
    stage: InstallationStage,
    completed_stages: Vec<InstallationStage>,
    started: Instant,
    finished: Option<Duration>,
    error: Option<String>,
}

impl PluginInstallation {
    fn new() -> Self {
        Self {
            stage: InstallationStage::CheckingHost,
            completed_stages: Vec::new(),
            started: Instant::now(),
            finished: None,
            error: None,
        }
    }

    fn snapshot(&self) -> Value {
        json!({
            "stage": self.stage,
            "completed_stages": self.completed_stages,
            "elapsed_ms": self.finished.unwrap_or_else(|| self.started.elapsed()).as_millis(),
            "timeout_ms": INSTALL_TIMEOUT.as_millis(),
            "running": self.finished.is_none(),
            "error": self.error,
        })
    }

    fn advance(&mut self, stage: InstallationStage) {
        if self.stage != stage {
            self.completed_stages.push(self.stage);
            self.stage = stage;
        }
    }

    fn finish(&mut self, error: Option<String>) {
        self.finished = Some(self.started.elapsed());
        self.error = error;
        if self.error.is_none() {
            self.advance(InstallationStage::Complete);
        }
    }
}

fn installation_preflight_script(requires_git: bool) -> String {
    let git_check = if requires_git {
        "command -v git >/dev/null 2>&1 || { echo 'Install Git on this host first' >&2; exit 1; }"
    } else {
        ""
    };
    format!(
        r#"set -eu
{RELEASE_PLATFORM_SCRIPT}
notify_target=$(notify_release_target)
{git_check}
command -v curl >/dev/null 2>&1 || {{ echo 'Install curl on this host first' >&2; exit 1; }}
notify_url="https://github.com/kosumic/whip/releases/download/whip-notify-v{version}/whip-notify-$notify_target.sha256"
if ! curl -q --fail --location --silent --show-error --head --proto '=https' --proto-redir '=https' --connect-timeout 5 --max-time 15 --output /dev/null "$notify_url"; then
  printf 'Whip notification plugin {version} for %s is unavailable. Check host network access and GitHub release availability.\n' "$notify_target" >&2
  exit 1
fi"#,
        version = whip_notify::PACKAGE_VERSION,
    )
}

#[derive(Deserialize)]
struct Paths {
    config: String,
    state: String,
    binary: String,
}

fn failure() -> HostRuntimeError {
    HostRuntimeError::InvalidConfiguration(
        "Host push notifications unavailable; install and enable whip-notify for this saved host session"
            .into(),
    )
}

fn check_installation_output(output: &crate::ssh::CommandOutput) -> Result<(), HostRuntimeError> {
    if output.exit_status == Some(0) {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&output.stderr);
    Err(HostRuntimeError::InvalidConfiguration(format!(
        "Host notification operation failed: {}",
        detail
            .chars()
            .rev()
            .take(4096)
            .collect::<String>()
            .chars()
            .rev()
            .collect::<String>()
    )))
}

impl HostRuntime {
    async fn notify_install(&self) -> Result<String, HostRuntimeError> {
        {
            let mut state = self.inner.state.lock();
            if state
                .notification_install
                .as_ref()
                .is_some_and(|progress| progress.finished.is_none())
            {
                return Err(HostRuntimeError::InvalidConfiguration(
                    "A notification plugin installation is already running on this host".into(),
                ));
            }
            state.notification_install = Some(PluginInstallation::new());
        }
        let result = tokio::time::timeout(INSTALL_TIMEOUT, self.notify_core_install())
            .await
            .unwrap_or_else(|_| {
                Err(HostRuntimeError::InvalidConfiguration(format!(
                    "Plugin installation timed out after {} minutes. Check this host's network access and installation status before retrying.",
                    INSTALL_TIMEOUT.as_secs() / 60,
                )))
            });
        if let Some(progress) = self.inner.state.lock().notification_install.as_mut() {
            progress.finish(result.as_ref().err().map(ToString::to_string));
        }
        result
    }

    fn notify_install_stage(&self, stage: InstallationStage) {
        if let Some(progress) = self.inner.state.lock().notification_install.as_mut() {
            progress.advance(stage);
        }
    }

    async fn notify_exec(
        &self,
        paths: &Paths,
        args: &[String],
        input: Option<&[u8]>,
    ) -> Result<String, HostRuntimeError> {
        if [&paths.binary, &paths.config, &paths.state]
            .iter()
            .any(|p| !p.starts_with('/') || p.len() > 4096 || p.contains('\0'))
        {
            return Err(failure());
        }
        let command = [&paths.binary, "--dirs", &paths.config, &paths.state]
            .into_iter()
            .map(shell_quote)
            .chain(args.iter().map(String::as_str).map(shell_quote))
            .collect::<Vec<_>>()
            .join(" ");
        let ssh = current_ssh(&self.inner)?;
        let output = tokio::time::timeout(Duration::from_secs(3), async {
            match input {
                Some(bytes) => ssh.execute_with_input(&command, bytes).await,
                None => ssh.execute(&command).await,
            }
        })
        .await
        .map_err(|_| failure())?
        .map_err(|_| failure())?;
        if output.exit_status != Some(0) || output.stdout_truncated {
            return Err(failure());
        }
        String::from_utf8(output.stdout).map_err(|_| failure())
    }

    async fn notification_command_inner(
        &self,
        operation: String,
        payload: String,
    ) -> Result<String, HostRuntimeError> {
        if payload.len() > 16384 {
            return Err(failure());
        }
        match operation.as_str() {
            "plugin-install-progress" => {
                return Ok(self
                    .inner
                    .state
                    .lock()
                    .notification_install
                    .as_ref()
                    .map_or(Value::Null, PluginInstallation::snapshot)
                    .to_string());
            }
            "plugin-status" => return Ok(self.notify_core_status().await?.to_string()),
            "plugin-install" => return self.notify_install().await,
            "plugin-set-enabled" => {
                let payload: Value = serde_json::from_str(&payload).map_err(|_| failure())?;
                let enabled = payload["enabled"].as_bool().ok_or_else(failure)?;
                return self.notify_core_set_enabled(enabled).await;
            }
            "plugin-uninstall" => {
                return Ok(self.notify_core_run("uninstall").await?.to_string());
            }
            "discover" => return self.notify_core_discover().await,
            _ => {}
        }
        let input: Value = serde_json::from_str(&payload).map_err(|_| failure())?;
        let paths: Paths = serde_json::from_value(input["paths"].clone()).map_err(|_| failure())?;
        let args = match operation.as_str() {
            "register" => vec!["register".into()],
            "unregister" => vec![
                "unregister".into(),
                input["device_id"].as_str().ok_or_else(failure)?.to_owned(),
            ],
            "renew" => {
                // A JS pulse proves the callback can run now. Android service health
                // alone cannot reach this method; iOS callers pulse only in foreground.
                let active = self.inner.monitoring.lock().health_enabled();
                let healthy = {
                    let state = self.inner.state.lock();
                    active
                        && state.connection == HostConnectionState::Connected
                        && !state.explicit_disconnect
                        && state.event.as_ref().is_some_and(|e| !e.retry_running)
                        && state.host_state.projection().freshness == HostFreshness::Fresh
                };
                if !healthy || event_sink().read().is_none() {
                    return Err(failure());
                }
                let id = input["device_id"].as_str().ok_or_else(failure)?;
                if !whip_notify::valid_id(id) {
                    return Err(failure());
                }
                vec!["lease".into(), "renew".into(), id.into()]
            }
            _ => return Err(failure()),
        };
        let registration = if operation == "register" {
            Some(serde_json::to_vec(&input["registration"]).map_err(|_| failure())?)
        } else {
            None
        };
        self.notify_exec(&paths, &args, registration.as_deref())
            .await
    }

    pub(crate) async fn notification_command(
        &self,
        operation: String,
        payload: String,
    ) -> Result<String, HostRuntimeError> {
        let inner = self.inner.clone();
        crate::runtime()
            .map_err(HostRuntimeError::SshTransportFailure)?
            .spawn(async move {
                HostRuntime { inner }
                    .notification_command_inner(operation, payload)
                    .await
            })
            .await
            .map_err(|_| failure())?
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn progress_records_real_steps_and_freezes_on_failure() {
        let mut progress = PluginInstallation::new();
        progress.advance(InstallationStage::CheckingRelease);
        progress.advance(InstallationStage::Downloading);
        progress.finish(Some("Download failed".into()));
        let snapshot = progress.snapshot();
        assert_eq!(snapshot["stage"], "downloading");
        assert_eq!(
            snapshot["completed_stages"],
            json!(["checking-host", "checking-release"])
        );
        assert_eq!(snapshot["running"], false);
        assert_eq!(snapshot["error"], "Download failed");
        assert_eq!(snapshot["timeout_ms"], json!(INSTALL_TIMEOUT.as_millis()));
        assert_eq!(snapshot["elapsed_ms"], progress.snapshot()["elapsed_ms"]);
    }

    #[test]
    fn enabling_an_existing_plugin_does_not_report_a_download() {
        let mut progress = PluginInstallation::new();
        progress.advance(InstallationStage::Enabling);
        progress.advance(InstallationStage::Verifying);
        progress.finish(None);
        assert_eq!(progress.snapshot()["stage"], "complete");
        assert_eq!(
            progress.snapshot()["completed_stages"],
            json!(["checking-host", "enabling", "verifying"])
        );
    }

    #[tokio::test]
    async fn a_failed_install_finishes_progress_without_affecting_another_host() {
        let runtime = HostRuntime {
            inner: super::super::tests::connected_runtime_inner("notify-progress-failed"),
        };
        let other = super::super::tests::connected_runtime_inner("notify-progress-other");
        assert!(runtime.notify_install().await.is_err());
        let snapshot = runtime
            .inner
            .state
            .lock()
            .notification_install
            .as_ref()
            .unwrap()
            .snapshot();
        assert_eq!(snapshot["stage"], "checking-host");
        assert_eq!(snapshot["running"], false);
        assert!(snapshot["error"].is_string());
        assert!(other.state.lock().notification_install.is_none());
    }
}
