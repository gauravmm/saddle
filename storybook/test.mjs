import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { compareSurface } from './parity.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

// Exercise a nested publication path, serving files directly without opening a port.
const base = 'https://storybook.invalid/artifact/';
const componentsOnly = process.argv.includes('--components');
const root = resolve(
  componentsOnly
    ? '../artifacts/storybook-components'
    : '../artifacts/storybook',
);
async function checkPair(page) {
  for (const width of [610, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('.frames.paired').evaluate(pane => {
      const surface = pane.querySelector('[data-simulation]');
      const img = pane.querySelector(
        'figure:nth-child(2) :is(.simulation,img[data-digest])',
      );
      const positions = () =>
        [surface, img].map(node => node.getBoundingClientRect());
      pane.scrollTop = 0;
      const [a, b] = positions();
      pane.scrollTop = 100;
      const [c, d] = positions();
      if (
        a.right > b.left ||
        Math.abs(a.top - b.top) > 1 ||
        pane.scrollTop < 1 ||
        Math.abs(a.top - c.top - (b.top - d.top)) > 0.1 ||
        surface.scrollTop !== 0
      )
        throw Error(
          JSON.stringify({
            a,
            b,
            c,
            d,
            top: pane.scrollTop,
            inner: surface.scrollTop,
          }),
        );
      pane.scrollTop = 0;
    });
  }
}
const browser = await chromium.launch();
try {
  const { entries } = JSON.parse(
    await readFile(resolve(root, 'index.json'), 'utf8'),
  );
  const stories = Object.values(entries).filter(s => s.type === 'story');
  assert.deepEqual(
    new Set(
      stories.filter(s => s.title.startsWith('Components/')).map(s => s.title),
    ),
    new Set([
      'Components/Basic',
      'Components/Intermediate',
      'Components/Composite',
    ]),
  );
  assert.equal(
    stories.some(s => s.title === 'Journeys'),
    !componentsOnly,
  );

  const results = [];
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  const cdp = await page.context().newCDPSession(page);
  const strict = process.argv.includes('--exact');
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(base)) return route.abort();
    const path = resolve(
      root,
      new URL(url).pathname.slice('/artifact/'.length),
    );
    if (!path.startsWith(root + sep)) return route.abort();
    return route.fulfill({ path }).catch(() => route.abort());
  });
  const failed = [];
  page.on('requestfailed', req => {
    if (req.failure().errorText !== 'net::ERR_ABORTED') failed.push(req.url());
  });
  page.on('pageerror', error => failed.push(error.message));
  page.on('console', msg => {
    if (msg.type() === 'error') console.error(msg.text());
  });
  await page.goto(base + 'index.html');
  await page.locator('#storybook-preview-iframe').waitFor();
  if (!componentsOnly) {
    await page.goto(base + 'index.html?path=/story/journeys--flow-2');
    const frame = page.frameLocator('#storybook-preview-iframe');
    await frame
      .locator('#storybook-root[data-checked=true]')
      .waitFor({ timeout: 20000 });
    await frame
      .getByRole('button', { name: /Screenshots/ })
      .first()
      .click();
    await frame.getByRole('combobox', { name: 'Step' }).selectOption('1');
    const regions = frame.locator('svg[aria-label="Native hit regions"] rect');
    assert.equal(await regions.count(), 0);
    const outline = page.locator(
      'button[title="Outline tool"],button[aria-label="Outline tool"]',
    );
    await outline.click();
    await regions.first().waitFor({ timeout: 5000 });
    await outline.click();
    await regions.first().waitFor({ state: 'detached', timeout: 5000 });
  }
  for (const story of stories) {
    console.log(story.title, story.name);
    assert(story.tags.includes('play-fn'), 'Missing play test');
    await page.goto(base + 'iframe.html?viewMode=story&id=' + story.id);
    await page
      .locator('#storybook-root[data-checked="true"]')
      .waitFor({ timeout: 20000 });
    if (story.id === 'components-composite--agent-actions') {
      await page.goto(
        base + 'iframe.html?viewMode=story&id=' + story.id + '&args=shell:true',
      );
      await page
        .locator('#storybook-root[data-checked="true"]')
        .waitFor({ timeout: 20000 });
      assert.equal(
        await page.getByText('Terminal', { exact: true }).count(),
        1,
      );
    }
    if (story.id === 'components-composite--slash-commands') {
      await page.goto(
        base + 'iframe.html?viewMode=story&id=' + story.id + '&args=scale:1.5',
      );
      await page
        .locator('#storybook-root[data-checked="true"]')
        .waitFor({ timeout: 20000 });
      assert.equal(
        await page
          .getByRole('textbox')
          .evaluate(node => getComputedStyle(node).fontSize),
        '24px',
      );
      await page.getByText(/Nested controls/).click();
      await page
        .getByRole('cell', { name: 'Draft' })
        .waitFor({ timeout: 2000 });
    }
    if (story.title !== 'Journeys') continue;
    const button = name => page.getByRole('button', { name, exact: true });
    const platforms = [];
    for (const [platform, label] of [
      ['android', 'Android'],
      ['ios', 'iOS'],
    ]) {
      if (!(await button(label).count())) continue;
      platforms.push(platform);
      await button(label + ' + Screenshots').click();
      const surface = page.locator('[data-simulation="' + platform + '"]');
      const steps = page.getByRole('combobox', { name: 'Step' });
      const count = await steps.locator('option').count();
      assert(count > 0);
      if (story.id === 'journeys--flow-1') {
        await page.locator('img[data-digest]').evaluate(img => img.decode());
        await checkPair(page);
      }
      if (strict)
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 1280,
          height: 900,
          deviceScaleFactor: platform === 'ios' ? 3 : 2.625,
          mobile: false,
        });
      for (let i = 0; i < count; i++) {
        await steps.selectOption(String(i));
        await page
          .locator('[data-simulation][data-step="' + i + '"]')
          .waitFor();
        const image = page.locator('img[data-digest]');
        const { src, digest } = await image.evaluate(async img => {
          await img.decode();
          return { src: img.src, digest: img.dataset.digest };
        });
        const name = new URL(src).pathname.split('/').pop();
        assert(src.endsWith('/captures/' + platform + '/' + name));
        assert(name.endsWith('-' + String(i + 1).padStart(2, '0') + '.png'));
        const native = await readFile(
          resolve(
            root,
            '..',
            platform === 'ios' ? 'journeys-ios' : 'journeys',
            name,
          ),
        );
        const published = await readFile(
          resolve(root, 'captures', platform, name),
        );
        assert(native.equals(published), 'Changed screenshot ' + name);
        assert.equal(createHash('sha256').update(native).digest('hex'), digest);
        const measurement = strict
          ? await compareSurface(surface, image, platform, name, cdp)
          : {};
        results.push({ platform, name, ...measurement });
      }
      if (strict) await cdp.send('Emulation.clearDeviceMetricsOverride');
      await button(label).click();
      assert.equal(await page.locator('img[data-digest]').count(), 0);
    }
    assert(platforms.length);
    if (platforms.length === 2) {
      await button('Android + iOS').click();
      assert.equal(await page.locator('[data-simulation]').count(), 2);
      if (story.id === 'journeys--flow-1') await checkPair(page);
    }
  }
  if (!componentsOnly) console.log(results.length, 'native images verified');
  if (strict) {
    await writeFile(
      resolve(root, '../storybook-parity.json'),
      JSON.stringify(results, null, 2),
    );
    const mismatches = results.filter(x => !x.exact);
    assert.equal(
      mismatches.length,
      0,
      'Non-identical live renders. See artifacts/storybook-parity.json',
    );
  }
  assert.deepEqual(failed, []);
  console.log(stories.length, 'Storybook checks passed');
} finally {
  await browser?.close();
}
