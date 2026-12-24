/* eslint-env browser */
import { useLayoutEffect, useRef, useState } from 'react';
import { expect } from 'storybook/test';
import ArrowUp from 'lucide-react-native/icons/arrow-up';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Keyboard from 'lucide-react-native/icons/keyboard';
import KeyboardOff from 'lucide-react-native/icons/keyboard-off';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import Monitor from 'lucide-react-native/icons/monitor';
import PanelLeft from 'lucide-react-native/icons/panel-left';
import PanelLeftClose from 'lucide-react-native/icons/panel-left-close';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import X from 'lucide-react-native/icons/x';
import { feedTargetHeight } from '@/src/lib/listStyles';
import { initialHosts, tasksByHost } from '@/src/stories/journeySeed';
import { tokyoNightPalette as colors } from '@/src/theme';
import './adaptive.css';

// Logical window bounds. Only the two separating fixtures reserve a hinge.
const windows = {
  Unfolded: { width: 960, height: 640, sidebar: 328 },
  Book: { width: 904, height: 660, sidebar: 372, hinge: 16 },
  Tabletop: { width: 768, height: 700, top: 336, hinge: 16 },
  Landscape: { width: 844, height: 390, inset: 36 },
  Cover: { width: 392, height: 738 },
};
const groups = initialHosts
  .filter(h => tasksByHost[h.toLowerCase()])
  .map(host => {
    const tasks = tasksByHost[host.toLowerCase()].map(
      ([space, title, status, agent, prompt]) => ({
        host,
        space,
        title,
        status,
        agent,
        prompt,
      }),
    );
    return { host, tasks };
  });
const start = groups[0].tasks[2];
const statusColors = {
  working: colors.green,
  done: colors.blue,
  blocked: colors.red,
  idle: colors.foregroundDark,
};
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const samples = {
  'Update quick start guide': [
    'Use the release build in the quick start. Check the links too.',
    'I replaced the debug install step and checked the links in the guide.',
    '$ git diff --stat\n docs/quick-start.md | 12 ++++++++----\n 1 file changed, 8 insertions(+), 4 deletions(-)',
    '$ npm run docs:check\n ✓  24 links checked\n ✓  No broken anchors',
    'The guide is ready for review. I left the troubleshooting section unchanged.',
  ],
  'Check keyboard & XR viewport': [
    'Check the terminal height after rotation.',
    'The keyboard inset is applied twice when the viewport shrinks. I can run the viewport tests to confirm.',
  ],
  'Compare XR pitch dead-zone': [
    'Compare the current pitch threshold with the last release.',
    '$ git diff HEAD~1 -- pitch.ts\n- const deadZone = 0.08\n+ const deadZone = 0.12',
    'Replaying the saved motion trace…',
  ],
  'Regenerate OpenRPC client': [
    'Check the generated client against the latest API.',
    '$ npm run generate\n ✓  Loaded OpenRPC schema\n ✓  Generated 32 methods',
    'Checking the TypeScript bindings…',
  ],
  'Publish release notes': [
    'Check the changelog before publishing.',
    '$ git log --oneline -2\n 23a05d8a Tighten space headers\n ebd38105 Group pane actions',
    'I updated the release notes. The draft is ready to publish.',
  ],
  'Review database migration': [
    '$ git status --short\n M migrations/18.sql\n$ git diff --stat\n migrations/18.sql | 4 +++-',
  ],
};

function Section({ label, children, machine }) {
  const [open, setOpen] = useState(true);
  const Toggle = open ? ChevronDown : ChevronRight;
  return (
    <section>
      <button
        className={machine ? 'ad-host' : 'ad-space'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {machine && <Monitor color="currentColor" size={17} />}
        <b>{label}</b>
        <Toggle color="currentColor" size={16} />
      </button>
      <div hidden={!open}>{children}</div>
    </section>
  );
}

function Spaces({ active, sessions, select, dismiss }) {
  const row = (pane, grouped = false) => {
    const state = sessions[pane.title];
    const status = state?.status ?? pane.status;
    return (
      <button
        className="ad-row"
        aria-current={active === pane}
        data-status={status}
        key={pane.title}
        onClick={() => select(pane)}
      >
        <span>
          {pane.title}
          <small>
            {pane.agent || 'shell'}
            {!grouped && ' · ' + pane.space}
            {state?.draft && ' ✱'}
          </small>
          {status === 'blocked' && pane.prompt && <small>{pane.prompt}</small>}
        </span>
        {pane.agent && (
          <strong style={{ color: statusColors[status] }}>{status}</strong>
        )}
      </button>
    );
  };
  return (
    <>
      {dismiss && (
        <header>
          <b>Spaces</b>
          <button aria-label="Close Spaces" onClick={dismiss}>
            <X size={20} color="currentColor" />
          </button>
        </header>
      )}
      <div className="ad-list">
        {groups.map(({ host, tasks }) => {
          const spaces = Object.groupBy(tasks, pane => pane.space);
          const singles = tasks.filter(pane => spaces[pane.space].length === 1);
          return (
            <Section key={host} label={host} machine>
              {singles.length > 0 && (
                <div className="ad-singles">
                  {singles.map(pane => row(pane))}
                </div>
              )}
              {Object.entries(spaces).map(
                ([space, panes]) =>
                  panes.length > 1 && (
                    <Section key={space} label={space + '  ' + panes.length}>
                      <div className="ad-multiple">
                        {panes.map(pane => row(pane, true))}
                      </div>
                    </Section>
                  ),
              )}
            </Section>
          );
        })}
      </div>
    </>
  );
}

function Output({ pane, messages, positions }) {
  const log = useRef();
  // Follow new output and keyboard changes only while at the prompt.
  useLayoutEffect(() => {
    const box = log.current;
    const prior = positions.current.get(pane);
    box.scrollTop =
      prior?.messages === messages && prior?.top != null
        ? prior.top
        : box.scrollHeight;
  });
  return (
    <div
      className="ad-log"
      ref={log}
      role="log"
      aria-label="Terminal output"
      onScroll={({ currentTarget: box }) =>
        positions.current.set(pane, {
          messages,
          top:
            box.scrollHeight - box.scrollTop - box.clientHeight < 2
              ? null
              : box.scrollTop,
        })
      }
    >
      {samples[pane.title].map((line, index) => (
        <p
          key={line}
          className={
            line.startsWith('$') ? 'ad-code' : !index ? 'ad-command' : ''
          }
        >
          {line}
        </p>
      ))}
      {pane.prompt && !messages?.length && (
        <p className="ad-question">{pane.prompt}</p>
      )}
      {messages?.map((line, i) => (
        <p className="ad-command" key={i}>
          {line}
        </p>
      ))}
      <span className="ad-cursor" aria-hidden="true">
        ❯
      </span>
    </div>
  );
}

// A local editing surface to exercise keyboard overlap without sending data.
function Input({ session, update, keyboard, toggle, field }) {
  const draft = session.draft || '';
  const send = () => {
    if (!draft.trim()) return;
    update({
      messages: [...(session.messages || []), draft],
      draft: '',
      status: 'working',
    });
    field.current.focus();
  };
  const type = key => {
    const input = field.current;
    const { selectionStart: a, selectionEnd: b } = input;
    input.setRangeText(
      key === '⌫' ? '' : key === 'space' ? ' ' : key,
      key === '⌫' && a === b && a > 0
        ? graphemes.segment(input.value).containing(a - 1).index
        : a,
      b,
      'end',
    );
    update({ draft: input.value });
    input.focus();
  };
  const Icon = keyboard ? KeyboardOff : Keyboard;
  return (
    <div className="ad-writing">
      <div className="ad-compose">
        <button
          onClick={toggle}
          aria-label={keyboard ? 'Hide keyboard' : 'Show keyboard'}
        >
          <Icon color="currentColor" size={22} />
        </button>
        <span className="ad-mode" aria-hidden="true">
          <MessageCircle color="currentColor" size={17} />
        </span>
        <textarea
          ref={field}
          aria-label="Draft"
          rows={1}
          placeholder="Compose a message"
          value={draft}
          onChange={e => update({ draft: e.target.value })}
          onKeyDown={e => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button aria-label="Send" disabled={!draft.trim()} onClick={send}>
          <span>
            <ArrowUp color="currentColor" size={21} />
          </span>
        </button>
      </div>
      {keyboard && (
        <div className="ad-keyboard" onMouseDown={e => e.preventDefault()}>
          {[...'qwertyuiopasdfghjklzxcvbnm', '⌫', '/', 'space', '.'].map(
            key => (
              <button key={key} onClick={() => type(key)}>
                <span>{key}</span>
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function Workspace({ initial }) {
  const [posture, setPosture] = useState(initial);
  const [platform, setPlatform] = useState('Android');
  const [active, setActive] = useState(start);
  const [sessions, setSessions] = useState({});
  const [focusMode, setFocusMode] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [softKeys, setSoftKeys] = useState(null);
  const field = useRef();
  const positions = useRef(new Map());
  const focusAfterDrawer = useRef();
  const opener = useRef();
  const list = useRef();
  const stage = useRef();
  const session = sessions[active.title] || {};
  const { width, height, hinge, sidebar, top, inset } = windows[posture];
  const split = Boolean(sidebar && (hinge || !focusMode));
  const keyboard = softKeys ?? Boolean(top);
  const blocked =
    !split &&
    groups.some(group =>
      group.tasks.some(
        pane => (sessions[pane.title]?.status ?? pane.status) === 'blocked',
      ),
    );
  useLayoutEffect(() => {
    const input = field.current;
    if (input.selectionEnd === input.value.length)
      input.scrollTop = input.scrollHeight;
  }, [active, keyboard, posture, split, platform]);
  const toggleList = () => {
    if (sidebar) setFocusMode(!focusMode);
    else setDrawer(!drawer);
  };
  const update = values =>
    setSessions(old => ({
      ...old,
      [active.title]: { ...old[active.title], ...values },
    }));
  const select = pane => {
    if (pane.status === 'done' && !sessions[pane.title]?.status)
      setSessions(old => ({
        ...old,
        [pane.title]: { ...old[pane.title], status: 'idle' },
      }));
    setActive(pane);
    if (drawer) focusAfterDrawer.current = field;
    else field.current.focus();
    setDrawer(false);
  };
  useLayoutEffect(() => {
    const host = stage.current;
    const fit = () =>
      (host.firstElementChild.style.zoom = Math.min(
        1,
        host.clientWidth / width,
      ));
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    fit();
    return () => observer.disconnect();
  }, [width]);
  useLayoutEffect(() => {
    if (drawer) list.current.querySelector('button').focus();
    else {
      focusAfterDrawer.current?.current?.focus();
      focusAfterDrawer.current = null;
    }
  }, [drawer]);
  const dismiss = () => {
    focusAfterDrawer.current = opener;
    setDrawer(false);
  };
  const SideIcon = split ? PanelLeftClose : PanelLeft;
  const choose = (value, set, current) => (
    <button
      key={value}
      aria-pressed={value === current}
      onClick={() => set(value)}
    >
      {value}
    </button>
  );
  return (
    <>
      <div className="ad-controls" onMouseDown={e => e.preventDefault()}>
        <div>
          {Object.keys(windows).map(name =>
            choose(
              name,
              value => {
                setDrawer(false);
                setPosture(value);
              },
              posture,
            ),
          )}
        </div>
        <div>
          {['Android', 'iOS'].map(name => choose(name, setPlatform, platform))}
        </div>
      </div>
      <div className="ad-stage" ref={stage}>
        <div
          className="ad-device"
          data-platform={platform}
          data-posture={posture}
          style={{
            width,
            height,
            '--target': feedTargetHeight(platform.toLowerCase()) + 'px',
            '--sidebar': (split ? sidebar : 0) + 'px',
            '--fold': (hinge || 0) + 'px',
            '--top': top ? top + 'px' : 'minmax(0,1fr)',
            '--inset': (inset || 0) + 'px',
            '--ink': colors.foreground,
            '--muted': colors.foregroundDark,
            '--line': colors.surfaceRaised,
            '--android-panel': colors.surface,
            '--android-active': colors.primaryContainer,
            '--android-surface': colors.background,
            '--accent': colors.blue,
            '--green': colors.green,
            '--yellow': colors.yellow,
            '--red': colors.red,
          }}
          onKeyDown={e => {
            if (e.key !== 'Escape') return;
            if (drawer) dismiss();
            else if (keyboard) setSoftKeys(false);
          }}
        >
          <aside
            hidden={!split && !drawer}
            ref={list}
            className={drawer ? 'ad-drawer' : ''}
          >
            <Spaces
              active={active}
              sessions={sessions}
              select={select}
              dismiss={drawer ? dismiss : null}
            />
          </aside>
          {drawer && <div className="ad-shade" onClick={dismiss} />}
          <main inert={drawer} className="ad-terminal">
            <header>
              {(!hinge || top) && (
                <button
                  ref={opener}
                  className={blocked ? 'ad-attention' : ''}
                  title={blocked ? 'A pane needs you' : undefined}
                  aria-label={split ? 'Hide Spaces' : 'Show Spaces'}
                  onClick={toggleList}
                >
                  <SideIcon size={20} color="currentColor" />
                </button>
              )}
              <div className="ad-context">
                <b>{active.title}</b>
                <small>
                  {active.host} · {active.space}
                </small>
              </div>
            </header>
            <Output
              key={active.title}
              pane={active}
              messages={session.messages}
              positions={positions}
            />
          </main>
          <footer inert={drawer}>
            <Input
              session={session}
              update={update}
              keyboard={keyboard}
              toggle={() => setSoftKeys(!keyboard)}
              field={field}
            />
          </footer>
        </div>
      </div>
      <div className="ad-caption">
        <span>
          Simulated {width} × {height}
          {hinge ? ' · ' + hinge + ' px hinge' : ''}
        </span>
        <span>Try switching panes or folding with an unsent draft.</span>
      </div>
    </>
  );
}

function Preview({ initial }) {
  const [revision, reset] = useState(0);
  return (
    <article className="ad-preview">
      <Workspace key={revision} initial={initial} />
      <button
        className="ad-reset"
        aria-label="Reset preview"
        title="Reset preview"
        onClick={() => reset(revision + 1)}
      >
        <RotateCcw size={16} color="currentColor" />
      </button>
    </article>
  );
}

export default {
  title: 'Experiments/Adaptive',
  parameters: { layout: 'fullscreen' },
  render: args => <Preview {...args} />,
  async play({ canvas, canvasElement, userEvent }) {
    const button = name => canvas.getByRole('button', { name });
    const click = name => userEvent.click(button(name));
    const draft = () => canvas.getByRole('textbox', { name: 'Draft' });
    await userEvent.type(draft(), 'keep this');
    await click('Book');
    await click(/Compare XR pitch/);
    await expect(draft()).toHaveValue('');
    await click('iOS');
    await click('Landscape');
    await click('Show Spaces');
    await userEvent.keyboard('{Escape}');
    await expect(button('Show Spaces')).toHaveFocus();
    await click('Show Spaces');
    await click(/Update quick start/);
    await expect(draft()).toHaveFocus();
    await expect(draft()).toHaveValue('keep this');
    await click('Tabletop');
    await click('Send');
    await expect(canvas.getByRole('log')).toHaveTextContent('keep this');
    await click('Reset preview');
    button('Reset preview').blur();
    canvasElement.dataset.checked = 'true';
  },
};
export const Unfolded = { args: { initial: 'Unfolded' } };
export const Book = { args: { initial: 'Book' } };
export const Tabletop = { args: { initial: 'Tabletop' } };
export const Landscape = { args: { initial: 'Landscape' } };
