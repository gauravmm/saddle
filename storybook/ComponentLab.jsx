/* eslint-env browser */
import { useLayoutEffect, useRef, useState } from 'react';
import { expect, waitFor } from 'storybook/test';
import { AppFontScaleContext } from '@/src/hooks/useAppFontScale';
import { PreviewScheme } from './NativeWeb';
import { I18nextProvider } from 'react-i18next';
import { createInstance } from 'i18next';
import { en } from '@/src/locales/en';
import '@/global.css';
import './fonts.css';
import interLicense from '@/assets/gui-fonts/OFL.txt?url';
import monoLicense from '@/assets/terminal-fonts/OFL.txt?url';

function measure(node) {
  const rect = node.getBoundingClientRect();
  const css = getComputedStyle(node);
  return {
    width: Math.round(rect.width * 10) / 10,
    height: Math.round(rect.height * 10) / 10,
    padding: css.padding,
    radius: css.borderRadius,
    font: getComputedStyle(node.querySelector('[dir]') ?? node).fontSize,
    clipped:
      rect.width > node.parentElement.clientWidth ||
      node.scrollWidth > node.clientWidth ||
      node.scrollHeight > node.clientHeight,
  };
}

function MeasurementFrame({ children, width, minWidth, minHeight, dark }) {
  const frame = useRef();
  const [box, show] = useState();
  useLayoutEffect(() => {
    const root = frame.current;
    const controls = () =>
      Array.from(
        root.querySelectorAll(
          '[role="button"], [role="radio"], [role="switch"], [role="progressbar"], input, textarea',
        ),
      );
    const update = () => {
      show({
        ...measure(root.firstElementChild),
        controls: controls()
          .filter(node => node !== root.firstElementChild)
          .map(node => ({
            name:
              node.getAttribute('aria-label') ||
              node.textContent ||
              node.tagName,
            ...measure(node),
          })),
      });
    };
    const observer = new ResizeObserver(update);
    const watch = () => {
      observer.disconnect();
      observer.observe(root.firstElementChild);
      controls().forEach(node => observer.observe(node));
      update();
    };
    const changes = new MutationObserver(watch);
    changes.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    watch();
    return () => {
      observer.disconnect();
      changes.disconnect();
    };
  }, [children, width, dark]);
  const pass =
    box && box.width >= minWidth && box.height >= minHeight && !box.clipped;
  return (
    <article
      id="component-lab"
      className={dark ? 'dark' : ''}
      style={{ font: '14px/1.5 system-ui', maxWidth: 700 }}
    >
      <div
        style={{
          background: 'hsl(var(--background))',
          padding: 24,
          borderRadius: 16,
          overflow: 'auto',
        }}
      >
        <div
          style={{
            width,
            display: 'flex',
            outline: '1px dashed #7d899a',
            outlineOffset: 5,
          }}
          ref={frame}
          data-testid="specimen"
        >
          {children}
        </div>
      </div>
      {box && (
        <>
          <h3>
            {box.width} × {box.height} CSS px
          </h3>
          <div>
            Padding {box.padding}　·　Radius {box.radius}　·　Font {box.font}
          </div>
          <output style={{ color: pass ? '#146841' : '#b3251b' }}>
            {pass ? 'Pass' : 'Check size'} · minimum {minWidth} × {minHeight}
            {box.clipped && ' · content overflows'}
          </output>
          {box.controls.length > 0 && (
            <details>
              <summary>Nested controls ({box.controls.length})</summary>
              <table style={{ width: '100%', textAlign: 'left' }}>
                <thead>
                  <tr>
                    <th>Control</th>
                    <th>Size (px)</th>
                    <th>Padding</th>
                    <th>Font</th>
                  </tr>
                </thead>
                <tbody>
                  {box.controls.map((item, index) => (
                    <tr key={index}>
                      <td>{item.name}</td>
                      <td>
                        {item.width} × {item.height}
                        {item.clipped && ' · overflow'}
                      </td>
                      <td>{item.padding}</td>
                      <td>{item.font}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          <p>
            Use Controls to adjust the available width, theme, component props
            and size limits. Scale affects explicit text metrics. The dashed
            line marks the available space.
          </p>
          <details>
            <summary>Fonts and native rendering</summary>
            <p>
              Android and these examples use bundled{' '}
              <a href={interLicense}>Inter</a>. Native iOS uses the UIKit system
              font. The iOS preview requests the Apple system font and falls
              back to the browser’s system font on other platforms. Terminal and
              pane subtitles use <a href={monoLicense}>JetBrains Mono</a>. Font
              metrics and rasterization can differ. Use native captures to
              verify device output.
            </p>
          </details>
        </>
      )}
    </article>
  );
}

export const range = (min, max, step = 1) => ({
  control: { type: 'range', min, max, step },
});
export const choice = options => ({ control: 'select', options });

const i18n = createInstance();
i18n.init({
  lng: 'en',
  resources: { en: { translation: en } },
  keySeparator: false,
  initAsync: false,
});

export const lab = {
  args: { scale: 1, dark: false, width: 320, minWidth: 0, minHeight: 0 },
  argTypes: {
    scale: range(0.8, 2, 0.1),
    width: range(80, 640, 4),
    minWidth: range(0, 320),
    minHeight: range(0, 120),
  },
  decorators: [
    (Story, { args }) => (
      <MeasurementFrame {...args}>
        <I18nextProvider i18n={i18n}>
          <PreviewScheme.Provider value={args.dark ? 'dark' : 'light'}>
            <AppFontScaleContext.Provider value={args.scale}>
              <Story />
            </AppFontScaleContext.Provider>
          </PreviewScheme.Provider>
        </I18nextProvider>
      </MeasurementFrame>
    ),
  ],
};
export async function check({ canvas, canvasElement }) {
  const size = canvas.getByRole('status');
  await waitFor(() => expect(size).toHaveTextContent('Pass'));
  canvasElement.dataset.checked = 'true';
}
