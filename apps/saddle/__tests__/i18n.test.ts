jest.mock('expo-localization', () => ({ getLocales: () => [] }));

import { en } from '../src/locales/en';
import i18n, { languageForLocale } from '../src/i18n';

describe('localization resources', () => {
  it('maps device locales to English', () => {
    expect(languageForLocale({ languageCode: 'en', languageScriptCode: null, regionCode: 'US' })).toBe('en');
    expect(languageForLocale({ languageCode: 'ja', languageScriptCode: null, regionCode: 'JP' })).toBe('en');
    expect(languageForLocale({ languageCode: 'de', languageScriptCode: null, regionCode: 'DE' })).toBe('en');
    expect(languageForLocale(undefined)).toBe('en');
  });

  it('renders English translations, interpolation, and plurals through i18next', () => {
    const t = i18n.getFixedT('en');
    expect(t('settings.title')).toBe(en['settings.title']);
    expect(t('hosts.connectTo', { host: 'dev.example' })).toBe('Connect to dev.example');
    expect(t('hosts.count', { count: 0 })).toBe('0 servers on this device');
    expect(t('hosts.count', { count: 1 })).toBe('1 server on this device');
    expect(t('hosts.count', { count: 2 })).toBe('2 servers on this device');
  });

  it('describes hosts as general SSH destinations', () => {
    expect(en['about.tagline']).toBe('An Agent-native mobile SSH client, designed for Herdr');
    expect(en['hosts.emptyCopy']).toBe('Add an SSH destination to manage its Herdr session.');
    expect(en['connection.displayName']).toBe('Display name (optional)');
    expect(en['connection.hostOrIp']).toBe('SSH host or IP');
    expect(en['app.connectUnreachableError']).not.toMatch(/tailscale/i);
  });

  it('makes the command-free manual host path explicit', () => {
    expect(en['pairing.scan']).toBe('Scan pairing QR');
    expect(en['pairing.manual']).toBe('Enter host manually');
    expect(en['pairing.manualCopy']).toMatch(/^No commands needed on the host\./);
  });
});
