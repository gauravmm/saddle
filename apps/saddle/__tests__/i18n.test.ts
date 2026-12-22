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
    const count = (n: number, key: 'hosts.count_one' | 'hosts.count_other') =>
      en[key].replace('{{count}}', String(n));
    expect(t('settings.title')).toBe(en['settings.title']);
    expect(t('hosts.connectTo', { host: 'dev.example' })).toBe(
      en['hosts.connectTo'].replace('{{host}}', 'dev.example'),
    );
    expect(t('hosts.count', { count: 0 })).toBe(count(0, 'hosts.count_other'));
    expect(t('hosts.count', { count: 1 })).toBe(count(1, 'hosts.count_one'));
    expect(t('hosts.count', { count: 2 })).toBe(count(2, 'hosts.count_other'));
  });

  it('keeps retired Tailscale guidance out of the unreachable-host error', () => {
    expect(en['app.connectUnreachableError']).not.toMatch(/tailscale/i);
  });
});
