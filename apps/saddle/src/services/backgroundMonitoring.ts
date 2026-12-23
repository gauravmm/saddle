import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';

interface HerdrBackgroundNativeModule {
  observeMonitoring(): void;
  start(): Promise<void>;
  updateCounts(connected: number, disconnected: number, blocked: number): Promise<void>;
  stop(): Promise<void>;
  armPersistentAlert(
    notificationIdentifier: string,
    channelId: string,
    timeoutMs: number,
  ): Promise<void>;
  dismissPersistentAlert(notificationIdentifier: string | null): Promise<void>;
  prepareSpokenAlert(
    notificationIdentifier: string,
    channelId: string,
    persistent: boolean,
    vibrationPattern: number[],
    effectId: string,
  ): Promise<void>;
}

function nativeModule(includeIos = false): HerdrBackgroundNativeModule | null {
  if (Platform.OS !== 'android' && !(includeIos && Platform.OS === 'ios')) return null;
  const module = NativeModules.HerdrBackground as HerdrBackgroundNativeModule | undefined;
  if (!module) {
    throw new Error('HerdrBackground native module is not installed in this build');
  }
  return module;
}

export function observeBackgroundMonitoring(onChange: (active: boolean) => void) {
  const module = nativeModule();
  if (!module) return;
  const subscription = DeviceEventEmitter.addListener('SaddleMonitoringActive', onChange);
  module.observeMonitoring();
  return () => subscription.remove();
}

export async function updateMonitoringCounts(connected: number, disconnected: number, blocked: number): Promise<void> {
  await nativeModule()?.updateCounts(connected, disconnected, blocked);
}

export async function startBackgroundMonitoring(): Promise<void> {
  await nativeModule()?.start();
}

export async function stopBackgroundMonitoring(): Promise<void> {
  // Stop Android execution protection only; runtime lifetime is process-owned.
  const module = nativeModule();
  if (!module) return;
  await module.stop();
}

export async function armPersistentAgentAlert(
  notificationIdentifier: string,
  channelId: string,
  timeoutMs: number,
): Promise<void> {
  const module = nativeModule();
  if (!module) return;
  await module.armPersistentAlert(notificationIdentifier, channelId, timeoutMs);
}

export async function dismissPersistentAgentAlert(notificationIdentifier?: string): Promise<void> {
  const module = nativeModule(true);
  if (!module || (Platform.OS === 'ios' && typeof module.dismissPersistentAlert !== 'function')) return;
  await module.dismissPersistentAlert(notificationIdentifier ?? null);
}

export async function prepareSpokenAgentAlert(
  notificationIdentifier: string,
  channelId: string,
  persistent: boolean,
  vibrationPattern: number[],
  effectId: string,
): Promise<void> {
  const module = nativeModule(true);
  if (!module || (Platform.OS === 'ios' && typeof module.prepareSpokenAlert !== 'function')) return;
  await module.prepareSpokenAlert(notificationIdentifier, channelId, persistent, vibrationPattern, effectId);
}
