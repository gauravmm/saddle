import { useLayoutEffect, useRef, useState } from 'react';
import { expect } from 'storybook/test';
import { Simulation, playJourney } from './Simulation.jsx';
import './journey.css';

const labels = { android: 'Android', ios: 'iOS' };

function Capture({ platform, frame }) {
  const [show, inspect] = useState(false);
  const [size, resize] = useState();
  // Android stitches multiple scroll positions into full-height pages.
  // Bounds remain viewport-relative, so never place them on stitched pages.
  const canInspect = platform === 'ios' || !frame.fullHeight;
  const src = './captures/' + platform + '/' + frame.image;
  return (
    <figure>
      <figcaption>
        {labels[platform]} · Native screenshot
        {canInspect && (
          <label className="bounds-toggle">
            <input
              type="checkbox"
              checked={show}
              onChange={e => inspect(e.target.checked)}
            />{' '}
            Control bounds
          </label>
        )}
      </figcaption>
      <a className="capture" href={src} target="_blank" rel="noreferrer">
        <img
          onLoad={({ currentTarget: img }) =>
            resize({ w: img.naturalWidth, h: img.naturalHeight })
          }
          data-digest={frame.sha256}
          alt={frame.description}
          src={src}
        />
        {canInspect && show && size && (
          <svg
            viewBox={`0 0 ${size.w} ${size.h}`}
            aria-label="Native hit regions"
          >
            {frame.controls.map(({ label, id, bounds }, i) => {
              if (!bounds || !(label || id)) return null;
              const [l, t, r, b] = bounds.map(
                n => n * (platform === 'ios' ? 3 : 1),
              );
              if (r <= l || b <= t || (r - l >= size.w && b - t >= size.h))
                return null;
              return (
                <rect key={i} x={l} y={t} width={r - l} height={b - t}>
                  <title>
                    {label || id} · {bounds[2] - bounds[0]} ×{' '}
                    {bounds[3] - bounds[1]}
                  </title>
                </rect>
              );
            })}
          </svg>
        )}
      </a>
      <details>
        <summary>Visible controls ({frame.controls.length})</summary>
        <p>
          Viewport coordinates · {platform === 'android' ? 'pixels' : 'points'}
        </p>
        {frame.controls.map(({ label, id, bounds }, i) => (
          <div key={i}>
            {label} <code>{id}</code>
            {bounds && (
              <small>
                {' '}
                {bounds[2] - bounds[0]} × {bounds[3] - bounds[1]} at (
                {bounds[0]}, {bounds[1]})
              </small>
            )}
          </div>
        ))}
      </details>
    </figure>
  );
}

function hint(next) {
  if (!next) return 'Journey complete';
  if (next.type) return 'Type ' + next.type.trim() + ' and press Enter';
  if (next.field) return 'Enter “' + next.text + '” in ' + next.field;
  if (next.longPress) return 'Hold for 0.8 seconds · ' + next.longPress;
  return next.action;
}

export function Journey({ frames, coverage }) {
  const platforms = Object.keys(frames);
  const [mode, select] = useState(platforms[0]);
  const [step, change] = useState(0);
  const modes = platforms.flatMap(p => [
    [p, labels[p]],
    [p + '-capture', labels[p] + ' + Screenshots'],
  ]);
  if (platforms.length > 1) modes.push(['compare', 'Android + iOS']);
  const visible = mode === 'compare' ? platforms : [mode.split('-')[0]];
  const flow = frames[visible[0]];
  const pane = useRef(null);
  const paired = mode === 'compare' || mode.endsWith('-capture');
  useLayoutEffect(() => {
    pane.current.scrollTop = 0;
  }, [step, mode]);
  return (
    <main className="journey">
      <header>
        {modes.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={mode === id}
            onClick={() => select(id)}
          >
            {label}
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
      <p className="guide">Guided replay · {hint(flow.steps[step + 1])}</p>
      <div ref={pane} className={paired ? 'frames paired' : 'frames'}>
        {visible.map(platform => (
          <figure key={platform}>
            <figcaption>{labels[platform]} · Interactive</figcaption>
            <Simulation
              flow={frames[platform]}
              platform={platform}
              step={step}
              onStep={change}
            />
          </figure>
        ))}
        {mode.endsWith('-capture') && (
          <Capture platform={visible[0]} frame={flow.steps[step]} />
        )}
      </div>
    </main>
  );
}

export async function checkJourney(context) {
  const { canvas, canvasElement, args, userEvent } = context;
  const platforms = Object.keys(args.frames);
  await expect(canvas.getByRole('heading', { level: 1 })).toHaveTextContent(
    args.frames[platforms[0]].title,
  );
  const show = p =>
    userEvent.click(
      canvas.getByRole('button', { name: labels[p], exact: true }),
    );
  for (const p of platforms) {
    await show(p);
    await playJourney(context, p);
    await userEvent.selectOptions(
      canvas.getByRole('combobox', { name: 'Step' }),
      '0',
    );
  }
  await show(platforms[0]);
  canvasElement.dataset.checked = 'true';
}
