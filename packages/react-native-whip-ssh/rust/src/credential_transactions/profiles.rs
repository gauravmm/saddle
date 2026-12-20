use super::journal::{HostEnvelope, HostPending};
use super::storage::{encode, entry, now};
use super::{
    CredentialMaterial, CredentialResult, CredentialSlot, CredentialStorageKey,
    CredentialTransactionError, Result, Workflow,
};
use crate::{HostProfileRecord, HostProfileStore};
use std::sync::Arc;

impl Workflow {
    pub(super) async fn draft(&self) -> Result<Arc<HostProfileStore>> {
        if !self.operation.coordinator.state.lock().loaded {
            return Err(CredentialTransactionError::ProfilesUnavailable);
        }
        let draft = HostProfileStore::new();
        draft
            .hydrate(self.read_value(CredentialStorageKey::Hosts).await?)
            .map_err(|_| CredentialTransactionError::MalformedMetadata)?;
        Ok(draft)
    }

    pub(super) async fn canonical_hosts(&self) -> Result<Vec<HostProfileRecord>> {
        let store = HostProfileStore::new();
        store
            .hydrate(self.read_value(CredentialStorageKey::Hosts).await?)
            .map(|view| view.hosts)
            .map_err(|_| CredentialTransactionError::MalformedMetadata)
    }

    fn adopt(&self, store: Arc<HostProfileStore>) {
        let mut state = self.operation.coordinator.state.lock();
        state.store = store;
        state.loaded = true;
        drop(state);
    }

    async fn commit_profiles(
        &self,
        store: Arc<HostProfileStore>,
        journal: bool,
    ) -> Result<Vec<HostProfileRecord>> {
        let view = store
            .view()
            .map_err(|_| CredentialTransactionError::InvalidProfile)?;
        let mut entries = vec![entry(
            CredentialStorageKey::Hosts,
            Some(view.persisted_value),
        )];
        if journal {
            entries.push(self.journal_entry()?);
        }
        self.write_metadata(entries, false).await?;
        self.adopt(store);
        Ok(view.hosts)
    }

    pub(super) async fn load_hosts(
        &mut self,
        _from_storage: bool,
        _hosts: Option<String>,
        _legacy: Option<String>,
    ) -> Result<CredentialResult> {
        // A renderer snapshot can predate a queued mutation or a new adapter.
        // Read the committed values while holding the native transaction queue.
        let values = self
            .read_metadata(vec![
                CredentialStorageKey::Hosts,
                CredentialStorageKey::LegacyProfile,
            ])
            .await?;
        let (hosts, legacy) = (values[0].clone(), values[1].clone());
        let store = HostProfileStore::new();
        if let Some(value) = hosts {
            store
                .hydrate(Some(value))
                .map_err(|_| CredentialTransactionError::MalformedMetadata)?;
        } else if let Some(legacy) = legacy
            && let Some(host) = store
                .migrate_legacy(legacy, now())
                .map_err(|_| CredentialTransactionError::MalformedMetadata)?
        {
            let raw = self.read_secure(CredentialSlot::Legacy).await?;
            let material = raw
                .as_deref()
                .map(parse_host)
                .transpose()?
                .map(|envelope| envelope.material)
                .unwrap_or_default();
            store
                .upsert(host.clone(), now())
                .map_err(|_| CredentialTransactionError::InvalidProfile)?;
            if material.present() {
                let receipt = self.stage_host_write(&host.id, &host.username, true);
                self.commit_profiles(store, true).await?;
                let result = self.finish_host_write(&host, material, receipt).await;
                self.publish_repairs();
                result.map_err(|_| CredentialTransactionError::PartialCommit)?;
                return Ok(CredentialResult::Hosts {
                    hosts: self.operation.coordinator.view().hosts,
                });
            }
            self.commit_profiles(store, false).await?;
            self.publish_repairs();
            return Ok(CredentialResult::Hosts {
                hosts: self.operation.coordinator.view().hosts,
            });
        }
        self.adopt(store);
        // Retry only receipt-proven writes/deletions. Unknown writes remain
        // visible as repair IDs; loading metadata never invents a credential.
        for id in self.journal.hosts.clone().into_keys() {
            if self.reconcile_host(&id).await.is_err() {
                self.diagnostic("credential-transaction-repair-required", Some(&id));
            }
        }
        self.publish_repairs();
        Ok(CredentialResult::Hosts {
            hosts: self.operation.coordinator.view().hosts,
        })
    }

    pub(super) async fn save_host(
        &mut self,
        profile: HostProfileRecord,
        credential: CredentialMaterial,
    ) -> Result<CredentialResult> {
        let next = self.draft().await?;
        if self.journal.deleted.contains(&profile.id) {
            return Err(CredentialTransactionError::StaleProfile);
        }
        if next
            .view()
            .map_err(|_| CredentialTransactionError::MalformedMetadata)?
            .hosts
            .iter()
            .any(|host| host.id == profile.id && host.updated_at != profile.updated_at)
        {
            return Err(CredentialTransactionError::StaleProfile);
        }
        let host = next
            .normalize_profile(profile, None, next_timestamp(&next)?)
            .map_err(|_| CredentialTransactionError::InvalidProfile)?;
        // A new explicit save can repair an interrupted save of this same ID.
        self.journal.hosts.remove(&host.id);
        next.upsert(host.clone(), host.updated_at.clone())
            .map_err(|_| CredentialTransactionError::InvalidProfile)?;
        let host = next
            .view()
            .map_err(|_| CredentialTransactionError::InvalidProfile)?
            .hosts
            .into_iter()
            .find(|value| value.id == host.id)
            .ok_or(CredentialTransactionError::InvalidProfile)?;
        let receipt = if credential.present() {
            Some(self.stage_host_write(&host.id, &host.username, false))
        } else {
            self.journal
                .hosts
                .insert(host.id.clone(), HostPending::Clear);
            None
        };
        let hosts = self.commit_profiles(next, true).await?;
        let result = if let Some(receipt) = receipt {
            self.finish_host_write(&host, credential, receipt).await
        } else {
            self.finish_host_clear(&host.id).await
        };
        self.publish_repairs();
        result.map_err(|_| CredentialTransactionError::PartialCommit)?;
        Ok(CredentialResult::Saved { hosts, host })
    }

    pub(super) async fn delete_host(&mut self, id: String) -> Result<CredentialResult> {
        let next = self.draft().await?;
        next.remove(id.clone(), next_timestamp(&next)?)
            .map_err(|_| CredentialTransactionError::InvalidProfile)?;
        self.journal.deleted.insert(id.clone());
        self.journal.hosts.insert(id.clone(), HostPending::Clear);
        let hosts = self.commit_profiles(next, true).await?;
        let result = self.finish_host_clear(&id).await;
        self.publish_repairs();
        result.map_err(|_| CredentialTransactionError::PartialCommit)?;
        Ok(CredentialResult::Hosts { hosts })
    }

    pub(super) async fn mark_disconnected(&mut self, id: String) -> Result<CredentialResult> {
        let next = self.draft().await?;
        next.mark_disconnected(id, next_timestamp(&next)?)
            .map_err(|_| CredentialTransactionError::InvalidProfile)?;
        let hosts = self.commit_profiles(next, false).await?;
        self.publish_repairs();
        Ok(CredentialResult::Hosts { hosts })
    }

    pub(super) async fn finish_host_write(
        &mut self,
        host: &HostProfileRecord,
        material: CredentialMaterial,
        receipt: String,
    ) -> Result<()> {
        let envelope = HostEnvelope {
            material,
            receipt: Some(receipt),
        };
        self.write_secure(
            CredentialSlot::Host {
                id: host.id.clone(),
            },
            if host.username.is_empty() {
                host.id.clone()
            } else {
                host.username.clone()
            },
            Some(encode(&envelope)?),
            false,
        )
        .await?;
        self.operation.check()?;
        self.backup_committed_host(&host.id, &envelope.material)
            .await?;
        self.clear_host_pending(&host.id, true).await
    }

    async fn finish_host_clear(&mut self, id: &str) -> Result<()> {
        self.write_secure(
            CredentialSlot::Host { id: id.into() },
            String::new(),
            None,
            false,
        )
        .await?;
        self.operation.check()?;
        self.remove_backup(id).await?;
        self.clear_host_pending(id, true).await
    }

    pub(super) async fn read_host(
        &mut self,
        host: &HostProfileRecord,
        strict: bool,
    ) -> Result<CredentialMaterial> {
        if self.journal.deleted.contains(&host.id) {
            return Err(CredentialTransactionError::InvalidProfile);
        }
        self.reconcile_host(&host.id).await?;
        let raw = self
            .read_secure(CredentialSlot::Host {
                id: host.id.clone(),
            })
            .await;
        let mut invalid = false;
        let primary = match raw {
            Ok(Some(raw)) => match parse_host(&raw) {
                Ok(envelope) if envelope.material.present() => Some(envelope.material),
                _ => {
                    invalid = true;
                    self.diagnostic("keychain-credential-parse-failed", Some(&host.id));
                    None
                }
            },
            Ok(None) => None,
            Err(error) if strict => return Err(error),
            Err(_) => {
                self.diagnostic("keychain-credential-read-failed", Some(&host.id));
                None
            }
        };
        if let Some(primary) = primary {
            return Ok(primary);
        }
        if let Some(recovered) = self.recover_host(host).await? {
            return Ok(recovered);
        }
        if strict && invalid {
            return Err(CredentialTransactionError::MalformedCredential);
        }
        Ok(CredentialMaterial::default())
    }

    pub(super) async fn read_bound_host(
        &mut self,
        host: &HostProfileRecord,
        strict: bool,
    ) -> Result<CredentialMaterial> {
        let current = self
            .canonical_hosts()
            .await?
            .into_iter()
            .find(|current| current.id == host.id)
            .ok_or(CredentialTransactionError::StaleProfile)?;
        if current.created_at != host.created_at
            || current.host != host.host
            || current.port != host.port
            || current.username != host.username
            || current.auth_mode != host.auth_mode
            || current.jump_host_id != host.jump_host_id
            || current.forward_agent != host.forward_agent
        {
            return Err(CredentialTransactionError::StaleProfile);
        }
        self.read_host(host, strict).await
    }

    pub(super) async fn ensure_identity(
        &mut self,
        _host: HostProfileRecord,
        credential: CredentialMaterial,
    ) -> Result<CredentialResult> {
        Ok(CredentialResult::Material { credential })
    }
}

pub(super) fn parse_host(value: &str) -> Result<HostEnvelope> {
    serde_json::from_str(value).map_err(|_| CredentialTransactionError::MalformedCredential)
}

fn next_timestamp(store: &HostProfileStore) -> Result<String> {
    let mut millis = chrono::Utc::now().timestamp_millis();
    for host in store
        .view()
        .map_err(|_| CredentialTransactionError::MalformedMetadata)?
        .hosts
    {
        if let Ok(previous) = chrono::DateTime::parse_from_rfc3339(&host.updated_at) {
            millis = millis.max(previous.timestamp_millis().saturating_add(1));
        }
    }
    chrono::DateTime::from_timestamp_millis(millis)
        .map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .ok_or(CredentialTransactionError::InvalidProfile)
}
