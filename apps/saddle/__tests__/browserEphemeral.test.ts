import { BrowserRegistry } from '../src/browser/registry';
import { BrowserTunnelPreferences } from '../src/browser/tunnelPreferences';

test('a closed preview reopens blank and releases its native session', async () => {
  const end = jest.fn();
  const registry = new BrowserRegistry(false, end);
  const entry = registry.openLocal();
  const tab = entry.controller.newTab();
  entry.controller.navigation(tab.id, {
    url: 'https://example.test/private', title: 'Page', canGoBack: true, canGoForward: false,
  });
  registry.hide();
  expect(registry.entries.size).toBe(0);
  expect(end).toHaveBeenCalledTimes(1);
  const reopened = registry.openLocal();
  expect(reopened.controller.tabs.map(item => item.url)).toEqual(['about:blank']);
  await registry.dispose();
});

test('closing a manual SSH preview leaves an active agent session intact', async () => {
  const end = jest.fn();
  const registry = new BrowserRegistry(false, end);
  const identity = { runtimeId: 'host', paneId: 'pane', terminalId: 'term' };
  const transport = { startWebPreview: jest.fn(), stopPreview: jest.fn() };
  const agent = registry.ensure({ ...identity, sessionId: 'agent' }, transport);
  registry.ensure({ ...identity, paneId: 'other', sessionId: 'manual-host-other' }, transport);
  registry.open('manual-host-other');
  registry.hide();
  expect([...registry.entries.values()]).toEqual([agent]);
  expect(end).not.toHaveBeenCalled();
  await registry.close('agent');
  expect(end).toHaveBeenCalledTimes(1);
});

test('an upgrade keeps only SSH tunnel preferences and never restores browsing records', async () => {
  const key = 'whip.browser.library.v1';
  const data = new Map([
    [key, JSON.stringify({tunneled_hosts: ['host'], bookmarks: ['page'], history: ['page'], downloads: ['file']})],
    ['whip.browser.search-history.v1', 'query'],
    ['whip.browser.tabs.v1', 'page'],
  ]);
  const preferences = new BrowserTunnelPreferences({
    getItem: keyName => Promise.resolve(data.get(keyName) ?? null),
    setItem: (keyName, value) => { data.set(keyName, value); return Promise.resolve(); },
    removeItem: keyName => { data.delete(keyName); return Promise.resolve(); },
  });
  await preferences.load();
  expect(preferences.tunneling('host')).toBe(true);
  expect([...data]).toEqual([[key, JSON.stringify({tunneled_hosts: ['host']})]]);
  await preferences.setTunneling('host', false);
  expect(data.get(key)).toEqual(JSON.stringify({tunneled_hosts: []}));
});
