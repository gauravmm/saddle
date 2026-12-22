import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';

const appRoot = join(__dirname, '..');
const projectFile = (path: string) => readFileSync(join(appRoot, path), 'utf8');

// Independent expected policy. whip-app.db and the read-only legacy
// AsyncStorage database share the `database` domain; neither holds plaintext
// credentials (Keychain and the wrapped recovery key live outside it).
const EXPECTED_INCLUDES = [
  ['database', '.'],
  ['file', 'app-backgrounds/'],
  ['file', 'terminal-backgrounds/'],
  ['file', 'usage/usage.json'],
];
const EXPECTED_EXCLUDES: string[][] = [];

test('Android enables legacy and modern backup rules for the app', () => {
  const manifest = projectFile('android/app/src/main/AndroidManifest.xml');
  const packageJson = JSON.parse(projectFile('package.json')) as {
    dependencies?: Record<string, string>;
  };

  expect(packageJson.dependencies?.['@react-native-async-storage/async-storage'])
    .toBeDefined();
  expect(manifest).toContain('android:allowBackup="true"');
  expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"');
  expect(manifest).toContain(
    'android:dataExtractionRules="@xml/data_extraction_rules"',
  );
});

test.each([
  ['full-backup-content', 'backup_rules.xml'],
  ['cloud-backup', 'data_extraction_rules.xml'],
  ['device-transfer', 'data_extraction_rules.xml'],
])('%s has exactly the expected include and exclude rules', (section, resource) => {
  const xml = projectFile(`android/app/src/main/res/xml/${resource}`);
  const policies = new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName(section);
  expect(policies).toHaveLength(1);
  const rules = (tag: string) => Array.from(policies[0].getElementsByTagName(tag), entry => [
    entry.getAttribute('domain'), entry.getAttribute('path'),
  ]);
  expect(rules('include')).toEqual(EXPECTED_INCLUDES);
  expect(rules('exclude')).toEqual(EXPECTED_EXCLUDES);
});
