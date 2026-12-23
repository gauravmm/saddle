import { CredentialCommand, CredentialResult_Tags, type CredentialResult } from 'react-native-saddle-ssh/src/credentialTransactions';
import type { GlobalSshKey, GlobalSshKeyMaterial } from '../types';
import { credentialTransactions } from './credentialTransactions';

export interface SaveGlobalSshKeyInput {
  name: string;
  fingerprint: string;
  keyType: string;
  secret: string;
  passphrase: string;
}

function privateKeys(result: CredentialResult): GlobalSshKeyMaterial[] {
  if (result.tag !== CredentialResult_Tags.GlobalMaterials) throw new Error('Invalid native global key result');
  return result.inner.keys.map(({ metadata, secret, passphrase }) => ({ ...metadata, secret, passphrase }))
    .sort((left, right) => left.name.localeCompare(right.name));
}
export async function loadGlobalSshKeys(): Promise<GlobalSshKey[]> {
  const result = await credentialTransactions.run(new CredentialCommand.LoadGlobalKeys());
  if (result.tag !== CredentialResult_Tags.GlobalKeys) throw new Error('Invalid native global key result');
  return [...result.inner.keys].sort((left, right) => left.name.localeCompare(right.name));
}
export async function unlockGlobalSshKeychain(): Promise<GlobalSshKeyMaterial[]> {
  const result = await credentialTransactions.run(new CredentialCommand.UnlockGlobalKeys());
  return privateKeys(result);
}
export async function saveGlobalSshKey(_keys: GlobalSshKeyMaterial[], input: SaveGlobalSshKeyInput): Promise<GlobalSshKeyMaterial[]> {
  const result = await credentialTransactions.run(new CredentialCommand.SaveGlobalKey({ input }));
  return privateKeys(result);
}
export async function deleteGlobalSshKey(_keys: GlobalSshKeyMaterial[], id: string): Promise<GlobalSshKeyMaterial[]> {
  const result = await credentialTransactions.run(new CredentialCommand.DeleteGlobalKey({ id }));
  return privateKeys(result);
}
