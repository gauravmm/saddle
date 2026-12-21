import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { en } from './locales/en';
import {
  operationalErrorDetails,
  recordOperationalDiagnostic,
} from './services/operationalDiagnostics';

type LocalePreference = Pick<ReturnType<typeof getLocales>[number], 'languageCode' | 'languageScriptCode' | 'regionCode'>;
export type SupportedLanguage = 'en';

export function languageForLocale(_locale: LocalePreference | undefined): SupportedLanguage {
  return 'en';
}

export function deviceLanguage(): SupportedLanguage {
  return languageForLocale(getLocales()[0]);
}

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
  },
  lng: deviceLanguage(),
  fallbackLng: 'en',
  supportedLngs: ['en'],
  keySeparator: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
}).catch(error => {
  recordOperationalDiagnostic('error', 'Application', 'localization-initialization-failed', {
    ...operationalErrorDetails(error),
  });
});

export default i18n;
