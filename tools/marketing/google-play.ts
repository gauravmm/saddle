import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { version } from '../builds/app-version.cjs';
import { hashWorkingTree } from '../governance/check-ui-journeys.cjs';
import { feature, icon, phone, root, source } from './artwork.ts';
import { gallery, type Asset, type Field } from './gallery.ts';

const profiles = {
  phone: [9, 20],
  square: [1, 1],
  wide: [4, 3],
  cover: [10, 16],
} as const;
const controls = {
  'main-08': 'Jump to Needs you · 1',
  'terminal-03': 'terminal-input-keys',
  'terminal-05': 'terminal-compose-input',
  'launcher-06': 'launcher-agent',
  'launcher-11': 'Open Dev server tab',
  // These two frames come from the live SSH walkthrough, outside JourneyRecorder.
  'git-01': null,
  'sftp-01': null,
};
type Screen = {
  profile: keyof typeof profiles;
  id: keyof typeof controls;
  headline?: string;
  alt: string;
};
type Journey = { visible: { id: string; label: string }[] };

function read(path: string) {
  assert.equal(realpathSync(path), path, `Refusing symlink: ${path}`);
  return readFileSync(path);
}

function json(path: string): unknown {
  return JSON.parse(read(path).toString());
}

function validateText(value: string, limit: number, label: string) {
  assert(
    typeof value === 'string' &&
      value.trim() === value &&
      value.length > 0 &&
      value.length <= limit,
    `${label} must contain 1–${limit} characters`,
  );
}

function field(name: string, label: string, limit: number): Field {
  const value = read(join(source, 'en-US', name))
    .toString()
    .replace(/\n$/u, '');
  validateText(value, limit, label);
  if (limit <= 80)
    assert(!value.includes('\n'), `Unexpected newline in ${name}`);
  return { name, label, value, limit };
}

async function capture(artifacts: string, screen: Screen, inputs: string) {
  const { id, profile, headline } = screen;
  assert(
    Object.hasOwn(profiles, profile) && Object.hasOwn(controls, id),
    'Unsupported screen or profile',
  );
  const expected = controls[id];
  if (!expected) assert.equal(profile, 'phone');
  const folder = !expected
    ? 'journeys-play-live'
    : profile === 'phone'
      ? 'journeys'
      : `journeys-play-${profile}`;
  const dir = join(artifacts, folder);
  const recorded = json(join(dir, 'recorded.json')) as Record<string, string>;
  assert.equal(
    recorded[id.split('-')[0]],
    inputs,
    `Stale ${profile}/${id}. Rebuild and record the current UI.`,
  );
  if (expected) {
    const { visible } = json(join(dir, `${id}.ui.json`)) as Journey;
    const has = (key: string) =>
      visible.some(item => item.id === key || item.label === key);
    assert(
      has('android:id/content') && has(expected),
      `Wrong Android screen: ${profile}/${id}`,
    );
    if (profile === 'wide')
      assert(has('spaces-navigation'), 'Missing wide terminal sidebar');
  }
  const data = read(join(dir, `${id}.png`));
  const { format, width, height } = await sharp(data).metadata();
  const [w, h] = profiles[profile];
  assert(
    format === 'png' &&
      width * h === height * w &&
      Math.min(width, height) >= 960 &&
      Math.max(width, height) <= 3840,
    `Invalid ${profile} capture: ${width}×${height}`,
  );
  if (profile === 'phone') {
    assert.equal(width, 1080);
    validateText(headline ?? '', 80, id);
  }
  return { ...screen, data, width, height };
}

async function verifyAsset({ data, name, width, height, alt }: Asset) {
  validateText(alt, 140, name);
  const info = await sharp(data).metadata();
  const isIcon = name === 'icon.png';
  assert(
    info.format === 'png' &&
      info.depth === 'uchar' &&
      info.width === width &&
      info.height === height &&
      info.channels === (isIcon ? 4 : 3),
    `Invalid PNG: ${name}`,
  );
  assert(data.length <= (isIcon ? 1 : 8) * 1024 * 1024, `Oversize: ${name}`);
}

export function emit(
  artifacts: string,
  release: string,
  files: Map<string, Buffer>,
  check: boolean,
) {
  assert.equal(
    realpathSync(artifacts),
    artifacts,
    'Invalid artifacts directory',
  );
  let dir = artifacts;
  for (const part of ['google-play', release, 'marketing']) {
    dir = join(dir, part);
    if (!check && !existsSync(dir)) mkdirSync(dir);
    assert(lstatSync(dir).isDirectory(), `Invalid output directory: ${dir}`);
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    assert(
      entry.isFile() && files.has(entry.name),
      `Unexpected marketing file: ${entry.name}`,
    );
  }
  for (const [name, data] of files) {
    const path = join(dir, name);
    if (check) assert(read(path).equals(data), `Stale output: ${path}`);
    else writeFileSync(path, data);
  }
  console.log(
    `${check ? 'Verified' : 'Generated'} ${files.size} files in ${dir}`,
  );
}

export async function collect(
  artifacts: string,
  screens: Screen[],
  inputs: string,
  reviewed: unknown,
) {
  const frames = await Promise.all(
    screens.map(screen => capture(artifacts, screen, inputs)),
  );
  const hashes = Object.fromEntries(
    frames.map(({ id, profile, data }) => [
      `${profile}/${id}`,
      createHash('sha256').update(data).digest('hex'),
    ]),
  );
  assert.equal(
    new Set(Object.values(hashes)).size,
    frames.length,
    'Duplicate screenshot',
  );
  const phones = frames.filter(frame => frame.profile === 'phone');
  const folds = frames.filter(frame => frame.profile !== 'phone');
  assert(
    phones.length >= 4 && phones.length <= 8,
    'Expected 4–8 phone screenshots',
  );
  assert.deepEqual(
    folds.map(frame => frame.profile),
    ['square', 'wide', 'cover'],
  );
  if (reviewed !== undefined)
    assert.deepEqual(
      hashes,
      reviewed,
      'Unreviewed images. Inspect the Android captures and compare --hashes with reviewed.json.',
    );

  return { hashes, phones, folds };
}

async function main() {
  const args = process.argv.slice(2);
  assert(
    args.length === 0 ||
      (args.length === 1 && ['--check', '--hashes'].includes(args[0])),
    'Usage: node tools/marketing/google-play.ts [--check|--hashes]',
  );
  const gradle = read(
    join(root, 'apps/saddle/android/app/build.gradle'),
  ).toString();
  const code = /^\s*versionCode\s*=\s*(\d+)\s*$/mu.exec(gradle)?.[1];
  assert(code, 'Expected Android versionCode');
  const release = `${version}-${code}`;
  const fields = [
    field('title.txt', 'App name', 30),
    field('short-description.txt', 'Short description', 80),
    field('full-description.txt', 'Full description', 4000),
    field('release-notes.txt', 'Release notes', 500),
  ];
  const { inputs } = hashWorkingTree(root);
  const screens = json(join(source, 'screenshots.json')) as Screen[];
  const { hashes, phones, folds } = await collect(
    join(root, 'artifacts'),
    screens,
    inputs,
    args[0] === '--hashes' ? undefined : json(join(source, 'reviewed.json')),
  );
  if (args[0] === '--hashes') {
    console.log(JSON.stringify(hashes, null, 2));
    return;
  }
  const images: Asset[] = [
    {
      name: 'icon.png',
      alt: 'A dark saddle with a terminal prompt on the stirrup.',
      width: 512,
      height: 512,
      data: await icon(),
    },
    {
      name: 'feature.png',
      alt: 'Saddle, SSH and coding agents. Works with Herdr Core and the Herdr app. A terminal prompt above a desert valley at sunset.',
      width: 1024,
      height: 500,
      data: await feature(),
    },
  ];
  for (const [i, frame] of phones.entries()) {
    images.push({
      name: `phone-0${i + 1}.png`,
      alt: frame.alt,
      width: 1080,
      height: 1920,
      data: await phone(frame.data, frame.headline ?? ''),
    });
  }
  for (const { profile, data, width, height, alt } of folds) {
    images.push({
      name: `foldable-${profile}.png`,
      alt,
      width,
      height,
      data: await sharp(data).removeAlpha().png().toBuffer(),
    });
  }
  await Promise.all(images.map(verifyAsset));
  const files = new Map(images.map(({ name, data }) => [name, data]));
  for (const { name, value } of fields) {
    const output =
      name === 'release-notes.txt' ? `<en-US>\n${value}\n</en-US>\n` : value;
    files.set(name, Buffer.from(output));
  }
  files.set(
    'alt-text.txt',
    Buffer.from(images.map(({ name, alt }) => `${name}\n${alt}\n`).join('\n')),
  );
  files.set('index.html', Buffer.from(gallery(release, images, fields)));
  emit(join(root, 'artifacts'), release, files, args[0] === '--check');
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
