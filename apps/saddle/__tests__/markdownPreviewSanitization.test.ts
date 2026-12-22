/** @jest-environment node */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';

// Self-contained: the real runtime, marked and DOMPurify, with inline Markdown only.
const read = (path: string) => readFileSync(resolve(__dirname, '../../..', path), 'utf8');
const scripts = [
  read('node_modules/marked/lib/marked.umd.js'),
  read('node_modules/dompurify/dist/purify.min.js'),
  read('packages/webview-assets/diagram-renderer.js'),
  read('packages/webview-assets/markdown-preview-runtime.js'),
];
let dom: JSDOM;
let messages: Record<string, unknown>[];

beforeEach(() => {
  messages = [];
  dom = new JSDOM('<main id="markdown"></main>', { runScripts: 'outside-only', url: 'file:///android_asset/markdown-preview.html' });
  dom.window.ReactNativeWebView = { postMessage: (message: string) => messages.push(JSON.parse(message) as Record<string, unknown>) };
  dom.window.scrollTo = jest.fn();
  dom.window.ResizeObserver = class { observe() {} };
  for (const script of scripts) dom.window.eval(script);
});
afterEach(() => dom.window.close());

function clickEveryLink(): string[] {
  for (const link of dom.window.document.querySelectorAll('#markdown a')) {
    link.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  }
  return messages.filter(message => message.type === 'link').map(message => String(message.target));
}

test('strips script URLs, dangerous link schemes and event handlers, while forwarding web and relative links', () => {
  dom.window.herdrRenderMarkdown([
    '[js](javascript:alert(1)) [intent](intent://scan/#Intent;scheme=zxing;end) [file](file:///data/data/app/secret)',
    '<a href="jAvAsCrIpT&colon;alert(2)">entity</a> <a href="vbscript:msgbox(1)">vb</a>',
    '<img src="x.png" onerror="window.pwned = 1"> <details ontoggle="window.pwned = 2" open><summary>s</summary></details>',
    '<svg><script>window.pwned = 3</script></svg> <form action="https://evil.example"><button>go</button></form>',
    '[web](https://example.com/docs) [relative](docs/guide.md)',
  ].join('\n\n'), { scheme: 'dark', colors: {} }, 1);

  const root = dom.window.document.getElementById('markdown')!;
  expect(root.querySelectorAll('script, svg, form, button, [onerror], [ontoggle]')).toHaveLength(0);
  expect(dom.window.pwned).toBeUndefined();
  // Positive control: the safe links survive and are the only ones forwarded to native.
  expect(clickEveryLink()).toEqual(['https://example.com/docs', 'docs/guide.md']);
});
