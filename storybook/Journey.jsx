import { useState } from 'react';
import { expect } from 'storybook/test';
import './journey.css';

const labels = { android: 'Android', ios: 'iOS', compare: 'Side by side' };

export function Journey({ frames, review, coverage }) {
  const platforms = Object.keys(frames);
  const [mode, select] = useState(platforms[0]);
  const visible = mode === 'compare' ? platforms : [mode];
  const flow = frames[visible[0]];
  return (
    <main className="journey">
      <header>
        {[...platforms, ...(platforms.length > 1 ? ['compare'] : [])].map(
          key => (
            <button
              key={key}
              aria-pressed={mode === key}
              onClick={() => select(key)}
            >
              {labels[key]}
            </button>
          ),
        )}
        {review && (
          <a
            href="./captures/android/index.html#review"
            target="_blank"
            rel="noreferrer"
          >
            Design review ↗
          </a>
        )}
      </header>
      <h1>{flow.title}</h1>
      <p>{flow.goal}</p>
      {coverage && <small>{coverage}</small>}
      <ol className={mode}>
        {flow.steps.map(({ action }, index) => (
          <li key={index}>
            <h2>
              {index + 1}. {action}
            </h2>
            <div className="frames">
              {visible.map(key => {
                const { image, description, controls } =
                  frames[key].steps[index];
                const src = './captures/' + key + '/' + image;
                return (
                  <figure key={key}>
                    <figcaption>
                      <b>{labels[key]}</b> · {description}
                    </figcaption>
                    <a href={src} target="_blank" rel="noreferrer">
                      <img alt={description} src={src} />
                    </a>
                    <details>
                      <summary>Visible controls ({controls.length})</summary>
                      {controls.map(({ label, id }, i) => (
                        <div key={i}>
                          {label} <code>{id}</code>
                        </div>
                      ))}
                    </details>
                  </figure>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </main>
  );
}

export async function checkJourney({ canvas, canvasElement, args }) {
  await expect(canvas.getByRole('heading', { level: 1 })).toHaveTextContent(
    Object.values(args.frames)[0].title,
  );
  canvasElement.dataset.checked = 'true';
}
