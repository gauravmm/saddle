import assert from 'node:assert/strict';
import { join } from 'node:path';
import sharp from 'sharp';

export const root = join(import.meta.dirname, '../..');
export const source = join(root, 'store/google-play');
const assets = join(root, 'apps/saddle/assets');
const scene = join(source, 'landscape.svg');
const ink = '#2D3134';

// Load Saddle's own fonts. SVG text resolution otherwise depends on installed fonts.
async function line(text: string, size: number, mono = false) {
  const font = mono ? 'JetBrains Mono' : 'Inter Bold';
  const file = mono
    ? 'terminal-fonts/JetBrainsMono-Regular.ttf'
    : 'gui-fonts/Inter-Bold.ttf';
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  return sharp({
    text: {
      text: `<span foreground="${ink}">${escaped}</span>`,
      font: `${font} ${size}`,
      fontfile: join(assets, file),
      rgba: true,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

export function icon() {
  return sharp(join(assets, 'saddle-logo.svg')).ensureAlpha().png().toBuffer();
}

export async function feature() {
  const title = await line('Saddle', 124);
  const prompt = await line('> SSH & coding agents', 34, true);
  const compatibility = await line(
    'Works with Herdr Core and the Herdr app',
    26,
  );
  return sharp(scene)
    .composite([
      { input: title.data, left: 175, top: 86 },
      { input: prompt.data, left: 177, top: 203 },
      {
        input: {
          create: { width: 18, height: 36, channels: 3, background: '#bc4f30' },
        },
        left: 183 + prompt.info.width,
        top: 203,
      },
      { input: compatibility.data, left: 177, top: 249 },
    ])
    .removeAlpha()
    .png()
    .toBuffer();
}

export async function phone(capture: Buffer, caption: string) {
  const headline = await line(caption, 68);
  assert(headline.info.width < 1000, `Caption too wide: ${caption}`);
  const width = 756,
    height = 1680,
    left = 162,
    top = 170;
  const screen = await sharp(capture).resize(width).png().toBuffer();
  const landscape = await sharp(scene)
    .resize(1080, 735, { fit: 'cover' })
    .png()
    .toBuffer();
  return sharp({
    create: { width: 1080, height: 1920, channels: 3, background: '#f7f3ea' },
  })
    .composite([
      { input: landscape, top: 1185, left: 0 },
      {
        input: headline.data,
        top: Math.round((top - headline.info.height) / 2),
        left: Math.round((1080 - headline.info.width) / 2),
      },
      {
        input: {
          create: {
            width: width + 8,
            height: height + 8,
            channels: 3,
            background: ink,
          },
        },
        top: top - 4,
        left: left - 4,
      },
      { input: screen, top, left },
    ])
    .removeAlpha()
    .png()
    .toBuffer();
}
