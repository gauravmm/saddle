import {
  CredentialCommand,
  CredentialResult_Tags,
  CredentialTransactionError,
  type CredentialResult,
} from 'react-native-saddle-ssh/src/credentialTransactions';
import type { ConnectionProfile, HostProfile } from '../types';
import { CredentialTransactions, credentialTransactions, hostProfile, material, nativeHost } from './credentialTransactions';
import { reportBackgroundFailure } from './backgroundOperations';

export const CREDENTIAL_BACKUP_MIGRATION_KEY = 'herdr.credentials.backup-migration';
export const CREDENTIAL_BACKUP_MIGRATION_VERSION = '1';

export class HostProfilesUnavailableError extends Error {
  constructor() {
    super('Host profiles must be loaded successfully before they can be changed');
    this.name = 'HostProfilesUnavailableError';
  }
}

function hosts(result: CredentialResult): HostProfile[] {
  if (result.tag !== CredentialResult_Tags.Hosts) throw new Error('Invalid native host profile result');
  return result.inner.hosts.map(hostProfile);
}

/** Presentation subscriptions over the native transaction owner. */
export class HostProfileRepository {
  // Connections and the editor must publish through the same native owner.
  constructor(private readonly transactions: CredentialTransactions = credentialTransactions) {}
  subscribe(listener: (hosts: HostProfile[]) => void): () => void {
    let revision = 0n;
    const unsubscribe = this.transactions.subscribe(view => {
      if (view.revision < revision) return;
      revision = view.revision;
      listener(view.hosts.map(hostProfile));
    });
    const view = this.transactions.native.view();
    revision = view.revision;
    if (view.loaded) listener(view.hosts.map(hostProfile));
    return unsubscribe;
  }
  private async run(command: Parameters<CredentialTransactions['run']>[0]) {
    try { return await this.transactions.run(command); }
    catch (error) {
      if (error instanceof CredentialTransactionError.ProfilesUnavailable) throw new HostProfilesUnavailableError();
      throw error;
    }
  }
  async loadHostProfiles(): Promise<HostProfile[]> {
    const result = hosts(await this.run(new CredentialCommand.LoadHosts({ fromStorage: false })));
    scheduleCredentialBackupMigration(result);
    return result;
  }
  async loadHostProfilesFromStorage(stored: string | null, legacy: string | null): Promise<HostProfile[]> {
    return hosts(await this.run(new CredentialCommand.LoadHosts({ fromStorage: true, hosts: stored ?? undefined, legacy: legacy ?? undefined })));
  }
  async saveConnectionProfile(profile: ConnectionProfile): Promise<{ hosts: HostProfile[]; host: HostProfile }> {
    const result = await this.run(new CredentialCommand.SaveHost({ profile: nativeHost(profile), credential: material(profile) }));
    if (result.tag !== CredentialResult_Tags.Saved) throw new Error('Invalid native host save result');
    return { hosts: result.inner.hosts.map(hostProfile), host: hostProfile(result.inner.host) };
  }
  async markHostDisconnected(id: string): Promise<HostProfile[]> {
    return hosts(await this.run(new CredentialCommand.MarkDisconnected({ id })));
  }
  async deleteHostProfile(id: string): Promise<HostProfile[]> {
    return hosts(await this.run(new CredentialCommand.DeleteHost({ id })));
  }
}

const repository = new HostProfileRepository();
export const loadHostProfiles = repository.loadHostProfiles.bind(repository);
export const loadHostProfilesFromStorage = repository.loadHostProfilesFromStorage.bind(repository);
export const saveConnectionProfile = repository.saveConnectionProfile.bind(repository);
export const markHostDisconnected = repository.markHostDisconnected.bind(repository);
export const deleteHostProfile = repository.deleteHostProfile.bind(repository);
export const subscribeToHostProfiles = repository.subscribe.bind(repository);

export function scheduleCredentialBackupMigration(_hosts: readonly HostProfile[]): void {
  reportBackgroundFailure(migrateCredentialBackupsIfNeeded(_hosts), 'credential-backup-migration');
}
export async function migrateCredentialBackupsIfNeeded(_hosts: readonly HostProfile[]): Promise<void> {
  await credentialTransactions.run(new CredentialCommand.MigrateBackups());
}
export async function loadConnectionProfile(host: HostProfile): Promise<ConnectionProfile> {
  // A failed or malformed primary read must not look like an absent credential.
  const result = await credentialTransactions.run(new CredentialCommand.ReadHost({ host: nativeHost(host), strict: true }));
  if (result.tag !== CredentialResult_Tags.Material) throw new Error('Invalid native credential result');
  return { ...host, ...result.inner.credential };
}
export async function loadJumpHostConnectionProfiles(profiles: HostProfile[], profile: Pick<HostProfile, 'id' | 'jumpHostId'>): Promise<ConnectionProfile[]> {
  const { resolveJumpHostChain } = await import('../lib/hostProfiles');
  return Promise.all(resolveJumpHostChain(profiles, profile).map(host => loadConnectionProfile(host)));
}
