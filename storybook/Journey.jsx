import { useLayoutEffect, useRef, useState } from 'react';
import { expect } from 'storybook/test';
import './journey.css';

const labels = {
  android: 'Android',
  'android-unfolded': 'Android Unfolded',
  ios: 'iOS',
  compare: 'Android + iOS',
};

function Capture({ platform, frame, show }) {
  const [size, resize] = useState();
  const src = './captures/' + platform + '/' + frame.image;
  // XCUITest reports the application viewport in points. Android reports
  // pixels, including on stitched pages where each scroll reuses the origin.
  const ios = platform === 'ios';
  const viewport = frame.controls.find(
    ({ bounds }) => bounds?.[0] === 0 && bounds[1] === 0,
  )?.bounds;
  const width = ios ? viewport?.[2] : size?.w;
  const height = ios || frame.fullHeight ? viewport?.[3] : size?.h;
  const stitched = !ios && frame.fullHeight && size && size.h !== height;
  const controls = frame.controls.filter(({ label, id, bounds }) => {
    if (!bounds || !(label || id)) return false;
    const [l, t, r, b] = bounds;
    return r > l && b > t && !(l <= 0 && t <= 0 && r >= width && b >= height);
  });
  return (
    <figure>
      <figcaption>{labels[platform]}</figcaption>
      <a className="capture" href={src} target="_blank" rel="noreferrer">
        <img
          onLoad={({ currentTarget: img }) =>
            resize({ w: img.naturalWidth, h: img.naturalHeight })
          }
          data-digest={frame.sha256}
          alt={frame.description}
          src={src}
        />
        {show &&
          size &&
          !stitched &&
          width &&
          height &&
          controls.length > 0 && (
            <svg
              viewBox={`0 0 ${width} ${height}`}
              aria-label="Native hit regions"
            >
              {controls.map(({ label, id, bounds: [l, t, r, b] }, i) => (
                <rect key={i} x={l} y={t} width={r - l} height={b - t}>
                  <title>
                    {label || id} · {r - l} × {b - t} {ios ? 'pt' : 'px'}
                  </title>
                </rect>
              ))}
            </svg>
          )}
      </a>
      {show && stitched && (
        <p>Stitched screenshot. Bounds below refer to individual viewports.</p>
      )}
      {controls.length ? (
        <details>
          <summary>Visible controls ({controls.length})</summary>
          <p>Viewport coordinates · {ios ? 'points' : 'pixels'}</p>
          {controls.map(({ label, id, bounds: [l, t, r, b] }, i) => (
            <div key={i}>
              {label} <code>{id}</code>
              <small>
                {r - l} × {b - t} at ({l}, {t})
              </small>
            </div>
          ))}
        </details>
      ) : (
        <small>No control bounds recorded.</small>
      )}
    </figure>
  );
}

export function Journey({ frames, coverage, outline }) {
  const platforms = Object.keys(frames);
  const [mode, select] = useState(platforms[0]);
  const [step, change] = useState(0);
  const modes =
    frames.android && frames.ios ? [...platforms, 'compare'] : platforms;
  const compare = mode === 'compare';
  const visible = compare ? ['android', 'ios'] : [mode];
  const flow = frames[visible[0]];
  const pane = useRef(null);
  useLayoutEffect(() => {
    pane.current.scrollTop = 0;
  }, [step, mode]);
  return (
    <main className="journey" data-mode={mode} data-outline={outline}>
      <header>
        {modes.map(id => (
          <button
            key={id}
            aria-pressed={mode === id}
            onClick={() => {
              // Only the unfolded terminal has steps for hiding and restoring Spaces.
              const target = id === 'compare' ? frames.android : frames[id];
              change(Math.min(step, target.steps.length - 1));
              select(id);
            }}
          >
            {labels[id]}
          </button>
        ))}
      </header>
      <h1>{flow.title}</h1>
      <p>{flow.goal}</p>
      {coverage && <small>{coverage}</small>}
      <nav aria-label="Journey steps">
        <button disabled={!step} onClick={() => change(step - 1)}>
          Previous
        </button>
        <select
          aria-label="Step"
          value={step}
          onChange={e => change(Number(e.target.value))}
        >
          {flow.steps.map(({ action }, i) => (
            <option key={i} value={i}>
              {i + 1} / {flow.steps.length} · {action}
            </option>
          ))}
        </select>
        <button
          disabled={step === flow.steps.length - 1}
          onClick={() => change(step + 1)}
        >
          Next
        </button>
      </nav>
      <p>{flow.steps[step].description}</p>
      <small>
        Use the Outline tool in the toolbar to toggle recorded control bounds.
      </small>
      <div ref={pane} className={compare ? 'frames paired' : 'frames'}>
        {visible.map(platform => (
          <Capture
            key={platform + ':' + step}
            show={outline}
            platform={platform}
            frame={frames[platform].steps[step]}
          />
        ))}
      </div>
    </main>
  );
}

export async function checkJourney({ canvas, canvasElement, args }) {
  const first = Object.values(args.frames)[0];
  await expect(canvas.getByRole('heading', { level: 1 })).toHaveTextContent(
    first.title,
  );
  const image = canvas.getByRole('img');
  await image.decode();
  await expect(image).toHaveAttribute('data-digest', first.steps[0].sha256);
  canvasElement.dataset.checked = 'true';
}
