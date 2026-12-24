/* eslint-env browser */
import { useState, useEffect, useRef } from 'react';
import { expect, within } from 'storybook/test';
import Trash from 'lucide-react-native/icons/trash-2';
import Plus from 'lucide-react-native/icons/plus';
import Monitor from 'lucide-react-native/icons/monitor';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import {
  initialHosts,
  tasksByHost,
  emptyWorkspaces,
} from '@/src/stories/journeySeed';
import { feedTargetHeight } from '@/src/lib/listStyles';
import './simulation.css';
import './spaces.css';

export default {
  title: 'Experiments/Spaces',
  parameters: { layout: 'fullscreen' },
};

function seed() {
  return initialHosts.slice(0, 2).map(host => {
    const key = host.toLowerCase();
    const spaces = new Map();
    for (const [name, title, status] of tasksByHost[key]) {
      if (!spaces.has(name)) spaces.set(name, []);
      spaces.get(name).push({ title, status });
    }
    for (const name of emptyWorkspaces[key]) spaces.set(name, []);
    return {
      host,
      spaces: Array.from(spaces, ([name, panes]) => ({ name, panes })),
    };
  });
}

function Pane({ pane, detail }) {
  return (
    <div className="xp-pane task">
      <div>
        <b>{pane.title}</b>
        {detail && <small>{detail}</small>}
      </div>
      <span className={'xp-' + pane.status}>{pane.status}</span>
    </div>
  );
}

function SingleRow({ host, name, pane, open, plus }) {
  const [revealed, reveal] = useState(false);
  const start = useRef(null);
  const row = useRef(null);
  const front = useRef(null);
  useEffect(() => {
    if (!revealed) return;
    const away = e => {
      if (!row.current?.contains(e.target)) reveal(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  }, [revealed]);
  return (
    <div
      ref={row}
      className="xp-single"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          reveal(false);
          front.current.focus();
        }
      }}
    >
      <div
        ref={front}
        className="xp-row xp-front"
        role="button"
        tabIndex={0}
        aria-expanded={revealed}
        aria-label={
          pane.title +
          ', ' +
          pane.status +
          ', actions for ' +
          name +
          ' on ' +
          host
        }
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (!e.repeat) reveal(!revealed);
          }
        }}
        onClick={e => {
          if (e.detail === 0) reveal(!revealed);
        }}
        onPointerDown={e => {
          if (e.button !== 0) return;
          start.current = { x: e.clientX, y: e.clientY };
          if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerCancel={() => {
          start.current = null;
        }}
        onPointerUp={e => {
          const point = start.current;
          start.current = null;
          if (!point) return;
          const dx = e.clientX - point.x;
          if (Math.abs(e.clientY - point.y) < Math.max(10, Math.abs(dx)))
            reveal(dx < -32);
        }}
      >
        <Pane pane={pane} detail={name} />
      </div>
      {revealed && (
        <div className="xp-actions" onClick={() => reveal(false)}>
          {plus(name)}
          <button onClick={() => open({ host, close: name })}>Close</button>
        </div>
      )}
    </div>
  );
}

function Machine({ machine, showEmpty, open }) {
  const { host, spaces } = machine;
  const [folded, setFolded] = useState([]);
  const plus = name => (
    <button
      type="button"
      aria-label={
        name
          ? 'Add pane to ' + name + ' on ' + host
          : 'New session or add pane on ' + host
      }
      onClick={() => open({ host, name })}
    >
      <Plus size={19} color="currentColor" />
    </button>
  );
  const singles = spaces.filter(s => s.panes.length === 1);
  return (
    <section>
      <header className="machine">
        <Monitor size={17} />
        <b>{host}</b>
        <small>{host === 'Orchard' ? '32' : '14'} ms</small>
        {plus()}
      </header>
      {!!singles.length && (
        <div className="xp-list sim-group">
          {singles.map(({ name, panes }) => (
            <SingleRow
              key={name}
              host={host}
              name={name}
              pane={panes[0]}
              open={open}
              plus={plus}
            />
          ))}
        </div>
      )}
      {spaces.map(({ name, panes }) => {
        if (!panes.length)
          return (
            showEmpty && (
              <div key={name} className="xp-row xp-heading sim-space">
                <b>{name}</b>
                <small>No panes</small>
                {plus(name)}
              </div>
            )
          );
        if (panes.length === 1) return null;
        const closed = folded.includes(name);
        return (
          <div key={name}>
            <div className="xp-row xp-heading sim-space">
              <button
                type="button"
                aria-expanded={!closed}
                onClick={() =>
                  setFolded(
                    closed ? folded.filter(n => n !== name) : [...folded, name],
                  )
                }
              >
                <b>{name}</b>
                <small>{panes.length}</small>
                <ChevronRight
                  size={14}
                  color="currentColor"
                  style={{ transform: [{ rotate: closed ? '0deg' : '90deg' }] }}
                />
              </button>
              {plus(name)}
            </div>
            {!closed && (
              <div className="xp-list xp-group sim-group">
                {panes.map((pane, i) => (
                  <Pane key={i} pane={pane} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Experiment() {
  const [machines, setMachines] = useState(seed);
  const [revision, reset] = useState(0);
  const [showEmpty, setEmpty] = useState(false);
  const [dialog, open] = useState(null);
  const selected = machines.find(m => m.host === dialog?.host);
  function launch(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = dialog.name || data.get('space').trim();
    if (!name) return;
    const pane = { title: data.get('agent'), status: 'idle' };
    const spaces = dialog.name
      ? selected.spaces.map(s =>
          s.name === name ? { name, panes: [...s.panes, pane] } : s,
        )
      : [...selected.spaces, { name, panes: [pane] }];
    setMachines(machines.map(m => (m === selected ? { ...m, spaces } : m)));
    open(null);
  }
  return (
    <main className="xp-feed">
      <nav>
        <b>Single-pane spaces</b>
        <label>
          <input
            type="checkbox"
            checked={showEmpty}
            onChange={e => setEmpty(e.target.checked)}
          />{' '}
          Show empty spaces
        </label>
        <button
          onClick={() => {
            setMachines(seed());
            reset(n => n + 1);
            setEmpty(false);
          }}
        >
          Reset
        </button>
      </nav>
      <p>
        Swipe left on a single pane for Add pane and Close. The machine + also
        lists hidden empty spaces.
      </p>
      <div className="xp-pair">
        {['android', 'ios'].map(platform => (
          <article key={platform} aria-label={platform}>
            <h2>{platform === 'ios' ? 'iOS' : 'Android'}</h2>
            <div
              className="simulation"
              data-simulation={platform}
              style={{ '--feed-target': feedTargetHeight(platform) + 'px' }}
            >
              {machines.map(machine => (
                <Machine
                  key={revision + machine.host}
                  machine={machine}
                  showEmpty={showEmpty}
                  open={open}
                />
              ))}
            </div>
          </article>
        ))}
      </div>
      {dialog && (
        <dialog
          ref={node => {
            if (node && !node.open) node.showModal();
          }}
          onCancel={() => open(null)}
        >
          <small>{dialog.host}</small>
          {dialog.close ? (
            <>
              <h2>Close pane in “{dialog.close}”?</h2>
              <p>This leaves the space empty.</p>
              <div className="xp-row">
                <button onClick={() => open(null)}>Cancel</button>
                <button
                  className="xp-remove"
                  onClick={() => {
                    const spaces = selected.spaces.map(s =>
                      s.name === dialog.close && s.panes.length === 1
                        ? { ...s, panes: [] }
                        : s,
                    );
                    setMachines(
                      machines.map(m =>
                        m === selected ? { ...m, spaces } : m,
                      ),
                    );
                    open(null);
                  }}
                >
                  Close
                </button>
              </div>
            </>
          ) : dialog.remove ? (
            <>
              <h2>Remove empty space “{dialog.remove}”?</h2>
              <div className="xp-row">
                <button onClick={() => open({ host: dialog.host })}>
                  Cancel
                </button>
                <button
                  className="xp-remove"
                  onClick={() => {
                    const spaces = selected.spaces.filter(
                      s => s.name !== dialog.remove || s.panes.length,
                    );
                    setMachines(
                      machines.map(m =>
                        m === selected ? { ...m, spaces } : m,
                      ),
                    );
                    open({ host: dialog.host });
                  }}
                >
                  Remove
                </button>
              </div>
            </>
          ) : dialog.name || dialog.create ? (
            <form onSubmit={launch}>
              <h2>
                {dialog.name ? 'Add pane to ' + dialog.name : 'New session'}
              </h2>
              {dialog.create && (
                <label>
                  Space name
                  <input
                    name="space"
                    required
                    pattern=".*\S.*"
                    onChange={e =>
                      e.target.setCustomValidity(
                        selected.spaces.some(
                          s => s.name === e.target.value.trim(),
                        )
                          ? 'Choose an unused space name'
                          : '',
                      )
                    }
                  />
                </label>
              )}
              <label>
                Start
                <select name="agent">
                  {['Shell', 'Codex', 'Claude Code', 'Pi'].map(agent => (
                    <option key={agent}>{agent}</option>
                  ))}
                </select>
              </label>
              <button type="submit">
                {dialog.name ? 'Add pane' : 'Start session'}
              </button>
            </form>
          ) : (
            <>
              <button onClick={() => open({ ...dialog, create: true })}>
                New session
              </button>
              <h2>Add a pane to an existing space</h2>
              {selected.spaces.map(({ name, panes }) => (
                <div className="xp-row" key={name}>
                  <button onClick={() => open({ ...dialog, name })}>
                    {name}
                    <small>
                      {panes.length
                        ? panes.length +
                          ' pane' +
                          (panes.length === 1 ? '' : 's')
                        : 'No panes'}
                    </small>
                  </button>
                  {!panes.length && (
                    <button
                      className="xp-trash"
                      aria-label={'Remove empty space ' + name}
                      onClick={() => open({ ...dialog, remove: name })}
                    >
                      <Trash size={17} color="currentColor" />
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
          {!dialog.close && !dialog.remove && (
            <button onClick={() => open(null)}>Cancel</button>
          )}
        </dialog>
      )}
    </main>
  );
}
export const SinglePane = {
  render: () => <Experiment />,
  async play({ canvas, canvasElement, userEvent }) {
    const android = within(canvas.getByLabelText('android'));
    const ios = within(canvas.getByLabelText('ios'));
    for (const platform of ['android', 'ios']) {
      const surface = canvas.getByLabelText(platform);
      const row = surface.querySelector('.xp-front');
      const heading = surface.querySelector('.xp-heading');
      await expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(
        feedTargetHeight(platform) + 24,
      );
      await expect(
        heading.getBoundingClientRect().top -
          row.closest('.xp-list').getBoundingClientRect().bottom,
      ).toBe(8);
      await expect(
        getComputedStyle(heading.querySelector('button')).paddingBottom,
      ).toBe('8px');
    }
    const menu = android.getByLabelText(/actions for docs on Cherusci/);
    const target = android.getByText('Update quick start guide');
    await userEvent.pointer([
      { target, coords: { x: 220, y: 40 }, keys: '[MouseLeft>]' },
      { target, coords: { x: 40, y: 40 }, keys: '[/MouseLeft]' },
    ]);
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(android.getByText('Close'));
    await expect(canvas.getByText('Close pane in “docs”?')).toBeVisible();
    await userEvent.click(canvas.getByText('Cancel'));
    await expect(target).toBeVisible();
    menu.focus();
    await userEvent.keyboard(' ');
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard('{Enter}');
    await userEvent.click(android.getByText('Close'));
    await userEvent.click(
      within(canvas.getByRole('dialog')).getByText('Close'),
    );
    await expect(android.queryByText('Update quick start guide')).toBeNull();
    await userEvent.click(canvas.getByText('Reset'));
    android.getByLabelText(/actions for docs on Cherusci/).focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(
      android.getByLabelText('Add pane to docs on Cherusci'),
    );
    await userEvent.click(canvas.getByText('Add pane'));
    for (const device of [android, ios])
      await expect(
        device.getByRole('button', { name: 'docs 2' }),
      ).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(canvas.getByText('Show empty spaces'));
    for (const device of [android, ios]) {
      const hint = device.getByText('No panes');
      await expect(hint).toBeVisible();
      const plus = device.getByLabelText('Add pane to scratch on Cherusci');
      for (const label of [device.getByText('scratch'), hint]) {
        await expect(
          Math.abs(
            label.getBoundingClientRect().bottom -
              plus.getBoundingClientRect().bottom,
          ),
        ).toBeLessThanOrEqual(1);
      }
    }
    await userEvent.click(canvas.getByText('Show empty spaces'));
    await expect(ios.queryByText('scratch')).toBeNull();
    await userEvent.click(
      ios.getByLabelText('New session or add pane on Cherusci'),
    );
    const trash = () => canvas.getByLabelText('Remove empty space scratch');
    await expect(canvas.getAllByLabelText(/Remove empty space/)).toHaveLength(
      1,
    );
    await userEvent.click(trash());
    await expect(
      canvas.getByText('Remove empty space “scratch”?'),
    ).toBeVisible();
    await userEvent.click(canvas.getByText('Cancel'));
    await userEvent.click(trash());
    await userEvent.click(canvas.getByText('Remove'));
    await expect(canvas.queryByText('scratch')).toBeNull();
    await userEvent.click(canvas.getByText('Cancel'));
    await userEvent.click(canvas.getByText('Reset'));
    await userEvent.click(
      ios.getByLabelText('New session or add pane on Cherusci'),
    );
    await userEvent.click(canvas.getByText('scratch'));
    await userEvent.click(canvas.getByText('Add pane'));
    await expect(android.getByText('scratch')).toBeVisible();
    await userEvent.click(canvas.getByText('Reset'));
    canvasElement.dataset.checked = 'true';
  },
};
