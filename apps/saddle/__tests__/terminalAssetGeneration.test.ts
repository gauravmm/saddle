import { deepStrictEqual } from 'node:assert';
import {
  cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(__dirname, '../../..');
const outputDirectories = [
  'apps/saddle/android/app/src/main/assets',
];
let fixture: string;

function generate(...args: string[]) {
  return execFileSync(process.execPath, ['tools/builds/sync-terminal-assets.ts', ...args], {
    cwd: fixture,
    stdio: 'pipe',
  });
}

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), 'whip-terminal-assets-'));
  for (const directory of [
    'tools',
    'packages/webview-assets',
    'apps/saddle/src/lib',
    'apps/saddle/assets/terminal-fonts',
    'apps/saddle/assets/gui-fonts',
  ]) {
    cpSync(join(root, directory), join(fixture, directory), { recursive: true });
  }
  symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
});

afterEach(() => rmSync(fixture, { recursive: true, force: true }));

test('recreates the Android asset directory from source inputs alone', () => {
  for (const directory of outputDirectories) {
    expect(existsSync(join(fixture, directory))).toBe(false);
  }
  generate();

  const copies: Record<string, string> = {
    'marked.umd.js': 'node_modules/marked/lib/marked.umd.js',
    'purify.min.js': 'node_modules/dompurify/dist/purify.min.js',
    'markdown-preview.js': 'packages/webview-assets/markdown-preview-runtime.js',
    'markdown-Inter-Regular.ttf': 'apps/saddle/assets/gui-fonts/Inter-Regular.ttf',
    'markdown-Inter-Bold.ttf': 'apps/saddle/assets/gui-fonts/Inter-Bold.ttf',
    'chat-cjk-codepoints.bin': 'apps/saddle/assets/gui-fonts/WhipChatCJK.bin',
    'xterm.js': 'node_modules/@xterm/xterm/lib/xterm.js',
    'xterm.css': 'node_modules/@xterm/xterm/css/xterm.css',
    'addon-fit.js': 'node_modules/@xterm/addon-fit/lib/addon-fit.js',
    'addon-image.js': 'node_modules/@xterm/addon-image/lib/addon-image.js',
    'addon-serialize.js': 'node_modules/@xterm/addon-serialize/lib/addon-serialize.js',
    'addon-unicode11.js': 'node_modules/@xterm/addon-unicode11/lib/addon-unicode11.js',
    'pele.global.js': 'node_modules/pele/dist/pele.global.js',
    'pele-LICENSE.txt': 'node_modules/pele/LICENSE',
    'codemirror-LICENSE.txt': 'node_modules/codemirror/LICENSE',
    'diagram-renderer.js': 'packages/webview-assets/diagram-renderer.js',
    'mermaid-preview.js': 'packages/webview-assets/mermaid-preview-runtime.js',
  };
  const fonts = JSON.parse(readFileSync(join(root, 'apps/saddle/assets/terminal-fonts/manifest.json'), 'utf8')) as Record<
    'text' | 'cjk' | 'symbols' | 'unicodeSymbols',
    {
      regularFile: string;
      bundledRegularFile: string;
      licenseFile: string;
      bundledLicenseFile: string;
      boldFile?: string;
      bundledBoldFile?: string;
    }
  >;
  for (const font of [fonts.text, fonts.cjk, fonts.symbols, fonts.unicodeSymbols]) {
    copies[font.bundledRegularFile] = `apps/saddle/assets/terminal-fonts/${font.regularFile}`;
    copies[font.bundledLicenseFile] = `apps/saddle/assets/terminal-fonts/${font.licenseFile}`;
    if (font.boldFile && font.bundledBoldFile) copies[font.bundledBoldFile] = `apps/saddle/assets/terminal-fonts/${font.boldFile}`;
  }
  for (const directory of outputDirectories) {
    const html = 'herdr-terminal.html';
    expect(readdirSync(join(fixture, directory)).sort()).toEqual(
      [...Object.keys(copies), html, 'mermaid-preview.html', 'markdown-preview.html', 'code-editor.html', 'code-editor.js'].sort(),
    );
    for (const [destination, source] of Object.entries(copies)) {
      deepStrictEqual(
        readFileSync(join(fixture, directory, destination)),
        readFileSync(join(root, source)),
      );
    }
  }
  expect(() => generate('--check')).not.toThrow();
});

test.each([
  ['Android font', `${outputDirectories[0]}/jetbrains-mono-regular.woff2`],
  ['Android Unicode symbols', `${outputDirectories[0]}/noto-sans-symbols-2-regular.woff2`],
  ['Android license', `${outputDirectories[0]}/pele-LICENSE.txt`],
  ['Android editor', `${outputDirectories[0]}/code-editor.js`],
  ['Android HTML', `${outputDirectories[0]}/herdr-terminal.html`],
])('--check rejects missing and stale %s, and generation repairs it', (_label, output) => {
  generate();
  const path = join(fixture, output);
  rmSync(path);
  expect(() => generate('--check')).toThrow();
  writeFileSync(path, 'stale asset');
  expect(() => generate('--check')).toThrow();
  generate();
  expect(() => generate('--check')).not.toThrow();
});

test('removes retired fonts and the replaced Mermaid.js bundle', () => {
  generate();
  for (const directory of outputDirectories) {
    writeFileSync(join(fixture, directory, 'arphic-ukai-hk.woff2'), 'retired font');
    writeFileSync(join(fixture, directory, 'mermaid.min.js'), 'retired renderer');
    writeFileSync(join(fixture, directory, 'mermaid-LICENSE.txt'), 'retired license');
  }
  expect(() => generate('--check')).toThrow();
  generate();
  for (const directory of outputDirectories) {
    expect(existsSync(join(fixture, directory, 'arphic-ukai-hk.woff2'))).toBe(false);
    expect(existsSync(join(fixture, directory, 'mermaid.min.js'))).toBe(false);
    expect(existsSync(join(fixture, directory, 'mermaid-LICENSE.txt'))).toBe(false);
    expect(existsSync(join(fixture, directory, 'arphic-ukai-hk.ttf'))).toBe(true);
  }
  expect(() => generate('--check')).not.toThrow();
});
