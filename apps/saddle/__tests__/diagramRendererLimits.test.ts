/** @jest-environment node */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';

// Drives the real Pele bundle through Saddle's diagram-renderer.js configuration.
const read = (path: string) => readFileSync(resolve(__dirname, '../../..', path), 'utf8');
const pele = read('node_modules/pele/dist/pele.global.js');
const renderer = read('packages/webview-assets/diagram-renderer.js');
let dom: JSDOM;

beforeEach(() => {
  dom = new JSDOM('<main id="diagram"></main>', { runScripts: 'outside-only' });
  Object.defineProperty(dom.window.HTMLCanvasElement.prototype, 'getContext', {
    value: () => ({ measureText: (text: string) => ({ width: Array.from(text).length * 9 }) }),
  });
  dom.window.eval(`${pele}\nwindow.pele = { ...pele };`);
  dom.window.eval(renderer);
});
afterEach(() => dom.window.close());

const render = (source: string): string =>
  dom.window.whipRenderDiagram(source, dom.window.document.getElementById('diagram'), 1);
const chain = (edges: number) =>
  `flowchart LR\n${Array.from({ length: edges }, (_, index) => `N${index} --> N${index + 1}`).join('\n')}`;

test('renders diagram labels without emitting links or images', () => {
  const svg = render([
    'flowchart LR',
    'Start --> Finish',
    'click Finish "https://evil.example/navigate"',
    'Logo@{ img: "https://evil.example/pixel.png", label: "Logo" }',
  ].join('\n'));
  const document = new dom.window.DOMParser().parseFromString(svg, 'image/svg+xml');
  // Positive control: the diagram itself rendered with its labels.
  expect(document.documentElement.nodeName).toBe('svg');
  expect(document.documentElement.textContent).toEqual(expect.stringContaining('Finish'));
  expect(document.documentElement.textContent).toEqual(expect.stringContaining('Logo'));
  expect(document.querySelectorAll('a, image, foreignObject img')).toHaveLength(0);
  expect(svg).not.toContain('evil.example');
});

test('enforces the edge and source-size limits on otherwise valid diagrams', () => {
  expect(render(chain(500))).toContain('<svg');
  expect(() => render(chain(501))).toThrow(/edge limit/i);
  // Valid Mermaid padded past 100,000 characters with a comment line.
  const oversized = `flowchart LR\nA --> B\n%% ${'x'.repeat(100_000)}\n`;
  expect(() => render(oversized)).toThrow(/longer than the limit/i);
  expect(render(`flowchart LR\nA --> B\n%% ${'x'.repeat(40_000)}\n`)).toContain('<svg');
});
