import {
  copyFileSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';

const componentsOnly = process.argv.includes('--components');
const output = componentsOnly
  ? '../artifacts/storybook-components'
  : '../artifacts/storybook';
if (!componentsOnly)
  execFileSync(
    'python3',
    ['../tools/testing/prepare-storybook.py', ...process.argv.slice(2)],
    { stdio: 'inherit' },
  );
execFileSync('storybook', ['build', '--output-dir', output], {
  stdio: 'inherit',
  env: {
    ...process.env,
    STORYBOOK_DISABLE_TELEMETRY: '1',
    COMPONENTS_ONLY: String(componentsOnly),
  },
});
copyFileSync(
  '../apps/saddle/assets/gui-fonts/OFL.txt',
  output + '/Inter-OFL.txt',
);
// Keep the metadata queried by Storybook without exporting source snippets or build paths.
for (const service of ['story-docs', 'docgen']) {
  const dir = output + '/services/core/' + service;
  for (const name of readdirSync(dir)) {
    const file = dir + '/' + name;
    const data = JSON.parse(readFileSync(file, 'utf8'));
    for (const [key, { id, name, stories }] of Object.entries(
      data.components,
    )) {
      data.components[key] = { id, name };
      if (stories)
        data.components[key].stories = Object.fromEntries(
          Object.entries(stories).map(([key, { id, name }]) => [
            key,
            { id, name },
          ]),
        );
    }
    writeFileSync(file, JSON.stringify({ components: data.components }));
  }
}
