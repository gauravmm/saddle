import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

// Exercise a nested publication path, serving files directly without opening a port.
const base = 'https://storybook.invalid/artifact/';
const componentsOnly = process.argv.includes('--components');
const root = resolve(
  componentsOnly
    ? '../artifacts/storybook-components'
    : '../artifacts/storybook',
);
const browser = await chromium.launch();
try {
  const { entries } = JSON.parse(
    await readFile(resolve(root, 'index.json'), 'utf8'),
  );
  const stories = Object.values(entries).filter(s => s.type === 'story');
  assert(stories.some(s => s.title.startsWith('Components/')));
  assert.equal(
    stories.some(s => s.title === 'Journeys'),
    !componentsOnly,
  );

  const page = await browser.newPage();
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
  for (const story of stories) {
    console.log(story.title, story.name);
    assert(story.tags.includes('play-fn'), 'Missing play test');
    await page.goto(base + 'iframe.html?viewMode=story&id=' + story.id);
    await page
      .locator('#storybook-root[data-checked="true"]')
      .waitFor({ timeout: 6000 });
    if (story.title !== 'Journeys') continue;
    const compare = page.getByRole('button', { name: 'Side by side' });
    if (await compare.count()) await compare.click();
    const images = page.locator('#storybook-root img');
    assert(await images.count(), 'Missing native capture');
    await images.evaluateAll(nodes =>
      Promise.all(nodes.map(image => image.decode())),
    );
    if (await compare.count()) {
      assert.equal(
        await images.count(),
        2 * (await page.locator('#storybook-root li').count()),
      );
      await page.getByRole('button', { name: 'iOS' }).click();
      assert.equal(
        await images.count(),
        await page.locator('#storybook-root li').count(),
      );
    }
  }
  assert.deepEqual(failed, []);
  console.log(stories.length, 'Storybook checks passed');
} finally {
  await browser?.close();
}
