import { appStorage } from '../services/appStorage';

// Keep the existing host IDs when upgrading, without retaining any URL data.
const KEY = 'whip.browser.library.v1';

export class BrowserTunnelPreferences {
  private hosts = new Set<string>();
  private loading?: Promise<void>;
  private write = Promise.resolve();
  private revision = 0;
  private listeners = new Set<() => void>();

  constructor(private storage: Pick<typeof appStorage, 'getItem' | 'setItem' | 'removeItem'> = appStorage) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = () => this.revision;
  private changed() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }

  private encoded() {
    return JSON.stringify({tunneled_hosts: [...this.hosts]});
  }

  load(): Promise<void> {
    this.loading ??= this.read().catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    return this.loading;
  }

  private async read() {
    const raw = await this.storage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw) as {tunneled_hosts?: unknown};
      if (Array.isArray(data.tunneled_hosts)) {
        this.hosts = new Set(data.tunneled_hosts.filter((host): host is string => typeof host === 'string' && !!host));
      }
      if (raw !== this.encoded()) await this.storage.setItem(KEY, this.encoded());
    }
    for (const retired of ['whip.browser.tabs.v1', 'whip.browser.search-history.v1']) {
      if ((await this.storage.getItem(retired)) !== null) await this.storage.removeItem(retired);
    }
    this.changed();
  }

  tunneling = (host: string) => this.hosts.has(host);
  async setTunneling(host: string, enabled: boolean) {
    await this.load();
    if (enabled) this.hosts.add(host);
    else this.hosts.delete(host);
    const snapshot = this.encoded();
    const save = () => this.storage.setItem(KEY, snapshot);
    this.write = this.write.then(save, save);
    this.changed();
    await this.write;
  }
}

export const browserTunnels = new BrowserTunnelPreferences();
