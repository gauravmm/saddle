export const densityFor = platform =>
  ({ android: 2.625, 'android-unfolded': 3.25, ios: 3 })[platform];

// Compare browser pixels (never the reference <img>) at the native raster size.
// Only exclude status bars on the two pinned devices. Keep the tray journey intact.
export async function compareSurface(surface, image, platform, filename, cdp) {
  const [width, height] = await image.evaluate(img => [
    img.naturalWidth,
    img.naturalHeight,
  ]);
  const ios = platform === 'ios';
  const density = densityFor(platform);
  const top = filename.startsWith('notification-')
    ? 0
    : ios && width === 1206 && height === 2622
      ? 62 * density
      : !ios && width === 1080 && height >= 2400
        ? 63
        : 0;
  // Expand the shared scroller for capture so tall frames include their lower controls.
  const expanded = await surface.page().addStyleTag({
    content: '.journey .frames.paired { max-height: none; }',
  });
  const original = await surface.getAttribute('style');
  await surface.evaluate(
    (node, [w, h]) => {
      Object.assign(node.style, {
        width: w + 'px',
        zoom: '1',
        height: h + 'px',
        borderRadius: '0',
        minHeight: '0',
        overflow: 'clip',
      });
    },
    [width / density, (height - top) / density],
  );
  const clip = await surface.evaluate(async node => {
    await document.fonts.ready;
    const rect = node.getBoundingClientRect();
    return { x: rect.x + scrollX, y: rect.y + scrollY };
  });
  const { data: png } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: {
      ...clip,
      width: width / density,
      height: (height - top) / density,
      scale: 1,
    },
  });
  await surface.evaluate(
    (node, style) =>
      style === null
        ? node.removeAttribute('style')
        : node.setAttribute('style', style),
    original,
  );
  await expanded.evaluate(node => node.remove());
  return image.evaluate(
    async (native, { png, top }) => {
      const web = new Image();
      web.src = 'data:image/png;base64,' + png;
      await web.decode();
      const width = native.naturalWidth,
        height = native.naturalHeight - top;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(native, 0, -top);
      const pixels = () =>
        new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
      const reference = pixels();
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(web, 0, 0);
      const actual = pixels();
      let different = 0;
      for (let i = 0; i < actual.length; i++)
        if (actual[i] !== reference[i]) different++;
      const sizeMatches =
        web.naturalWidth === width && web.naturalHeight === height;
      return {
        width,
        height,
        top,
        browser: [web.naturalWidth, web.naturalHeight],
        different,
        exact: sizeMatches && different === 0,
      };
    },
    { png, top },
  );
}
