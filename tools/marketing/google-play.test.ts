import assert from 'node:assert/strict';
import {
  mkdirSync,
  realpathSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  symlinkSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import sharp from 'sharp';
import { collect, emit } from './google-play.ts';

function sandbox(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'saddle-marketing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

await test('only current, reviewed Android captures at native proportions enter the listing', async t => {
  const dir = sandbox(t);
  const fixtures = [
    ['phone', 'main-08', 1080, 2400],
    ['phone', 'terminal-03', 1080, 2400],
    ['phone', 'terminal-05', 1080, 2400],
    ['phone', 'launcher-06', 1080, 2400],
    ['square', 'main-08', 960, 960],
    ['wide', 'terminal-05', 1280, 960],
    ['cover', 'launcher-06', 960, 1536],
  ] as const;
  const screens = fixtures.map(([profile, id]) => ({
    profile,
    id,
    headline: 'Example',
    alt: 'Sample screen',
  }));
  const visible = [
    'android:id/content',
    'Jump to Needs you · 1',
    'terminal-input-keys',
    'terminal-compose-input',
    'launcher-agent',
    'spaces-navigation',
  ].map(id => ({ id }));
  const paths = [];
  for (const [i, [profile, id, width, height]] of fixtures.entries()) {
    const folder = join(
      dir,
      profile === 'phone' ? 'journeys' : `journeys-play-${profile}`,
    );
    mkdirSync(folder, { recursive: true });
    const file = join(folder, id);
    paths.push(file);
    writeFileSync(
      join(folder, 'recorded.json'),
      JSON.stringify({ main: 'ui', terminal: 'ui', launcher: 'ui' }),
    );
    writeFileSync(file + '.ui.json', JSON.stringify({ visible }));
    await sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: 12, g: i, b: 128 },
      },
    })
      .png()
      .toFile(file + '.png');
  }
  const { hashes } = await collect(dir, screens, 'ui', undefined);
  const validate = () => collect(dir, screens, 'ui', hashes);
  await validate();
  await assert.rejects(collect(dir, screens, 'next-ui', hashes), /Stale/);
  const controls = paths[0] + '.ui.json';
  const originalControls = readFileSync(controls);
  writeFileSync(
    controls,
    JSON.stringify({ visible: [{ id: 'android:id/content' }] }),
  );
  await assert.rejects(validate(), /Wrong Android screen/);
  writeFileSync(controls, originalControls);
  const original = readFileSync(paths[0] + '.png');
  writeFileSync(
    paths[0] + '.png',
    await sharp(original).negate().png().toBuffer(),
  );
  await assert.rejects(validate(), /Unreviewed images/);
  writeFileSync(paths[0] + '.png', original);
  writeFileSync(paths[5] + '.png', original);
  await assert.rejects(validate(), /Invalid wide capture/);
});

await test('the public gallery refuses stale files, extra files and linked destinations', t => {
  const dir = sandbox(t);
  const files = new Map([['index.html', Buffer.from('public')]]);
  const output = join(dir, 'google-play', '1-1', 'marketing');
  const verify = () => emit(dir, '1-1', files, true);
  emit(dir, '1-1', files, false);
  verify();
  writeFileSync(join(output, 'index.html'), 'stale');
  assert.throws(verify, /Stale output/);
  writeFileSync(join(output, 'review.txt'), 'private');
  assert.throws(verify, /Unexpected marketing file/);
  const redirect = join(dir, 'google-play', '2-1');
  symlinkSync(output, redirect, 'dir');
  assert.throws(
    () => emit(dir, '2-1', files, false),
    /Invalid output directory/,
  );
});
