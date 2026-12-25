import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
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
async function checkPair(page) {
  for (const width of [610, 1280]) {
    await page.setViewportSize({ width, height: width === 610 ? 400 : 900 });
    await page.locator('.frames.paired').evaluate(pane => {
      const images = pane.querySelectorAll('.capture img[data-digest]');
      const positions = () =>
        Array.from(images, img => img.getBoundingClientRect());
      pane.scrollTop = 0;
      const [a, b] = positions();
      pane.scrollTop = 100;
      const [c, d] = positions();
      if (
        a.right > b.left ||
        Math.abs(a.top - b.top) > 1 ||
        pane.scrollTop < 1 ||
        Math.abs(a.top - c.top - pane.scrollTop) > 0.1 ||
        Math.abs(b.top - d.top - pane.scrollTop) > 0.1
      )
        throw Error(
          JSON.stringify({
            a,
            b,
            c,
            d,
            top: pane.scrollTop,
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

  let verified = 0;
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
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
    // Search step 2 is a single viewport on every platform.
    await frame.getByRole('combobox', { name: 'Step' }).selectOption('1');
    const regions = frame.locator(
      '.capture svg[aria-label="Native hit regions"] rect',
    );
    assert.equal(await regions.count(), 0);
    const outline = page.locator(
      'button[title="Outline tool"],button[aria-label="Outline tool"]',
    );
    await outline.click();
    await regions.first().waitFor({ timeout: 5000 });
    const compare = frame.getByRole('button', { name: 'Android + iOS' });
    if (await compare.count()) await compare.click();
    // Compare the native viewBox with the recorder's viewport, in pixels
    // on Android and points on iOS. Both overlays must fit their image.
    for (const capture of await frame.locator('.capture').all()) {
      const img = capture.locator('img');
      const [platform, file] = (await img.getAttribute('src'))
        .split('/')
        .slice(-2);
      const folder = platform === 'ios' ? 'journeys-ios' : 'journeys';
      const report = JSON.parse(
        await readFile(
          resolve(root, '..', folder, file.replace('.png', '.ui.json')),
          'utf8',
        ),
      );
      const overlay = capture.locator('svg');
      await overlay.waitFor();
      assert.equal(
        await overlay.getAttribute('viewBox'),
        report.visible[0].bounds.join(' '),
      );
      assert.deepEqual(await overlay.boundingBox(), await img.boundingBox());
    }
    if (await compare.count()) {
      // Search starts with a stitched Android feed beside a single iOS viewport.
      await frame.getByRole('button', { name: 'Previous' }).click();
      await frame.getByText(/Stitched screenshot/).waitFor();
      assert.equal(
        await frame.locator('.capture').first().locator('svg').count(),
        0,
      );
      await frame
        .locator('.capture')
        .last()
        .locator('svg rect')
        .first()
        .waitFor();
    }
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
    const steps = page.getByRole('combobox', { name: 'Step' });
    const images = page.locator('.capture img[data-digest]');
    const sources = {};
    for (const [platform, label] of [
      ['android', 'Android'],
      ['android-unfolded', 'Android Unfolded'],
      ['ios', 'iOS'],
    ]) {
      if (!(await button(label).count())) continue;
      await button(label).click();
      const count = await steps.locator('option').count();
      assert(count > 0);
      if (platform === 'android-unfolded' && story.id === 'journeys--flow-5')
        assert.equal(count, 8);
      sources[platform] = [];
      for (let i = 0; i < count; i++) {
        await steps.selectOption(String(i));
        const { src, digest } = await images.evaluate(async img => {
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
            platform === 'android' ? 'journeys' : 'journeys-' + platform,
            name,
          ),
        );
        const published = await readFile(
          resolve(root, 'captures', platform, name),
        );
        assert(native.equals(published), 'Changed screenshot ' + name);
        assert.equal(createHash('sha256').update(native).digest('hex'), digest);
        sources[platform].push(src);
        verified++;
      }
      assert(await button('Next').isDisabled());
    }
    assert(Object.keys(sources).length);
    if (sources.android && sources.ios) {
      await button('Android + iOS').click();
      await steps.selectOption('0');
      const checkImages = async index => {
        const pair = await images.evaluateAll(async imgs => {
          await Promise.all(imgs.map(img => img.decode()));
          return imgs.map(img => img.src);
        });
        assert.deepEqual(pair, [sources.android[index], sources.ios[index]]);
      };
      await checkImages(0);
      if (story.id === 'journeys--flow-1') await checkPair(page);
      assert(await button('Previous').isDisabled());
      if (sources.android.length > 1) {
        await button('Next').click();
        await checkImages(1);
        await button('Previous').click();
        await checkImages(0);
      }
      await button('Android').click();
      assert.equal(await images.count(), 1);
    } else assert.equal(await button('Android + iOS').count(), 0);
  }
  if (!componentsOnly) console.log(verified, 'native images verified');
  assert.deepEqual(failed, []);
  console.log(stories.length, 'Storybook checks passed');
} finally {
  await browser?.close();
}
