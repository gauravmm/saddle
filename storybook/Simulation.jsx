/* eslint-env browser */
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { expect, within } from 'storybook/test';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import { Text } from '@/src/components/ui/text';
import {
  tasksByHost,
  emptyWorkspaces,
  initialHosts,
  demoFolders,
  agents as installed,
} from '@/src/stories/journeySeed';
import Globe from 'lucide-react-native/icons/globe';
import SettingsIcon from 'lucide-react-native/icons/settings';
import Monitor from 'lucide-react-native/icons/monitor';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Server from 'lucide-react-native/icons/server';
import Search from 'lucide-react-native/icons/search';
import { feedTargetHeight } from '@/src/lib/listStyles';
import { measureFeed } from './feedLayout';
import './simulation.css';

// Guided replay. Recompute from the recorded actions so scrubbing, comparing
// platforms and replaying a gesture all produce the same state.
const Replay = createContext(null);
const terminalInput = 'Terminal input';
const target = s =>
  s?.tap ||
  s?.longPress ||
  s?.swipeLeft ||
  s?.field ||
  (s?.type && terminalInput);

function Action({ name, children, kind = '' }) {
  const { next, advance } = useContext(Replay);
  const active = target(next) === name;
  const down = useRef(null);
  const gesture = active && (next.longPress || next.swipeLeft);
  if (gesture) {
    return (
      <button
        type="button"
        aria-label={name}
        className={kind}
        onContextMenu={event => event.preventDefault()}
        onPointerDown={e => {
          down.current = { x: e.clientX, time: performance.now() };
          if (e.currentTarget.hasPointerCapture && e.isTrusted)
            e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerCancel={() => (down.current = null)}
        onPointerUp={e => {
          const start = down.current;
          down.current = null;
          if (
            start &&
            (next.longPress
              ? performance.now() - start.time >= 650
              : start.x - e.clientX >= 36)
          )
            advance();
        }}
        onClick={e => {
          if (e.detail === 0) advance();
        }}
      >
        {children}
      </button>
    );
  }
  return (
    <div className={kind}>
      <Button accessibilityLabel={name} disabled={!active} onPress={advance}>
        <Text
          style={{
            color: 'inherit',
            fontSize: 'inherit',
            fontWeight: 'inherit',
          }}
        >
          {children || name}
        </Text>
      </Button>
    </div>
  );
}

function Field({ name, value = '' }) {
  const { next, advance } = useContext(Replay);
  const active = target(next) === name;
  return (
    <Input
      accessibilityLabel={name}
      defaultValue={value}
      placeholder={name}
      editable={active}
      onChangeText={v => {
        if (active && next.text === v) advance();
      }}
      onSubmitEditing={e => {
        if (active && next.type === e.nativeEvent.text + '\n') advance();
      }}
      style={{
        color: 'inherit',
        padding: 10,
        minHeight: 40,
        fontSize: 15,
        flex: 1,
      }}
    />
  );
}

const blockedTitle = tasksByHost.cherusci[0][1];
const spaces = initialHosts.flatMap(host => {
  const tasks = tasksByHost[host.toLowerCase()] ?? [];
  return [...new Set(tasks.map(t => t[0]))].map(space => [
    host,
    space,
    tasks
      .filter(t => t[0] === space)
      .map(([, title, state, , activity]) => [
        title,
        state[0].toUpperCase() + state.slice(1),
        activity,
      ]),
  ]);
});

function Jump({ label, blocked }) {
  return (
    <Action name={'Jump to ' + label} kind={blocked ? 'jump danger' : 'jump'}>
      {label}
    </Action>
  );
}

function Feed({ single, added, empty }) {
  const { history, current } = useContext(Replay);
  const query = history.find(s => s.field)?.text;
  const folded = new Set();
  for (const { tap } of history) {
    if (tap?.startsWith('Jump to Needs')) folded.delete('whip-xr on Cherusci');
    if (tap?.includes(' window')) {
      const key = tap.split(',')[0];
      if (folded.has(key)) folded.delete(key);
      else folded.add(key);
    }
  }
  const hosts = single || query ? ['Cherusci'] : ['Cherusci', 'Orchard'];
  const disconnected = query
    ? []
    : [...(added ? ['Studio'] : []), ...initialHosts.slice(hosts.length)];
  const offlineCount =
    disconnected.length + (empty || !hosts.includes('Orchard') ? 0 : 1);
  const nav = useRef();
  useLayoutEffect(() => {
    if (current.tap === 'Close browser')
      nav.current.scrollLeft = nav.current.scrollWidth;
  }, [current]);
  return (
    <>
      <div className="sim-row sim-toolbar">
        <div className="sim-row sim-nav" ref={nav}>
          {!empty && <Jump label="Needs you · 1" blocked />}
          {hosts.map(host => (
            <Jump key={host} label={host} />
          ))}
          {offlineCount > 0 && <Jump label={'Offline · ' + offlineCount} />}
          <Action name="Open browser" kind="browser">
            <Globe size={18} color="currentColor" />
          </Action>
        </div>
        <Action name="Settings">
          <SettingsIcon size={18} color="currentColor" />
        </Action>
      </div>
      <div className="sim-search">
        <Search size={18} color="#686c70" />
        <Field name="Search spaces, hosts and paths" value={query} />
      </div>
      {hosts.map(host => {
        const offline = !empty && host === 'Orchard';
        const Machine = offline
          ? WifiOff
          : host === 'Orchard'
            ? Server
            : Monitor;
        const groups = empty
          ? emptyWorkspaces[host.toLowerCase()].map(space => [host, space, []])
          : spaces.filter(
              ([h, space]) => h === host && (!query || space === 'whip-xr'),
            );
        return (
          <section key={host} className={offline ? 'offline' : ''}>
            <div className="sim-row machine">
              <b>
                <Machine size={17} />
                {host}
              </b>
              <small>
                {offline
                  ? 'Last seen 1h 07m ago'
                  : host === 'Orchard'
                    ? '32ms　⌁⌁⌁'
                    : '14ms　⌁⌁⌁'}
              </small>
              {!offline && <Action name={'New session on ' + host}>＋</Action>}
            </div>
            {!groups.length && <div className="sim-empty">No spaces</div>}
            {groups.map(([, space, tasks]) => {
              const entries = query ? tasks.slice(0, 1) : tasks;
              const key = space + ' on ' + host;
              const status = entries[0]?.[1];
              const count = !entries.length
                ? 'No panes'
                : entries.length === 1
                  ? '1 window'
                  : entries.length + ' windows';
              const badge = ['Blocked', 'Done'].includes(status)
                ? '1 ' + status.toLowerCase()
                : '';
              const closed = folded.has(key);
              return (
                <div key={key}>
                  <div className="sim-row sim-space">
                    <Action
                      name={[key, count, badge].filter(Boolean).join(', ')}
                      kind="grow"
                    >
                      <span className="sim-title">
                        <span className="sim-space-name">{space}</span>
                        <span className="sim-count">
                          {entries.length || count}
                        </span>
                        {entries.length > 0 && (
                          <span className="fold">
                            {badge && (
                              <span
                                style={{
                                  visibility: closed ? 'visible' : 'hidden',
                                }}
                              >
                                {badge}
                              </span>
                            )}
                            <ChevronRight
                              size={14}
                              color="currentColor"
                              style={{
                                transform: [
                                  { rotate: closed ? '0deg' : '90deg' },
                                ],
                              }}
                            />
                          </span>
                        )}
                      </span>
                    </Action>
                    {!offline && (
                      <Action name={'Add pane to ' + key}>＋</Action>
                    )}
                  </div>
                  {!closed && entries.length > 0 && (
                    <div className="sim-group">
                      {entries.map(([title, state, activity]) => {
                        const name =
                          'Open ' +
                          title +
                          ' terminal on ' +
                          host +
                          ', ' +
                          (offline ? 'Offline, last known ' : '') +
                          state +
                          (activity ? ', ' + activity : '');
                        const swipe = current.swipeLeft === name;
                        return (
                          <div key={title} className={'sim-row task ' + state}>
                            <Action name={name} kind="grow">
                              {title}
                              <br />
                              <small>
                                ◉　{space}
                                {activity && (
                                  <>
                                    <br />
                                    {activity}
                                  </>
                                )}
                              </small>
                            </Action>
                            <strong>{state}</strong>
                            {swipe && (
                              <Action
                                kind="close"
                                name={'Close ' + title + ' tab'}
                              >
                                Close
                              </Action>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
      {disconnected.map(host => (
        <section className="offline" key={host}>
          <div className="sim-row machine">
            <b>
              <WifiOff size={16} />
              {host}
            </b>
            {host === 'Build' && <small>Last seen 1h 23m ago</small>}
            <Action name={'Connect to ' + host} kind="sim-connect">
              Connect
              <ChevronRight size={16} color="currentColor" />
            </Action>
          </div>
        </section>
      ))}
    </>
  );
}

function Overlay({ children, sheet = false }) {
  return (
    <div className={'sim-overlay' + (sheet ? ' sheet' : '')}>
      <div role="dialog">{children}</div>
    </div>
  );
}

function Editor({ tab }) {
  const { current } = useContext(Replay);
  const edit = !!current.longPress;
  return (
    <Overlay>
      <b>
        {edit
          ? 'Edit space'
          : tab
            ? 'Close “' + blockedTitle + '” on Cherusci?'
            : 'Close space?'}
      </b>
      {edit ? (
        <>
          <p>Space name</p>
          <Field name="Space name" value="whip-xr" />
          <Action kind="danger" name="Close space" />
        </>
      ) : (
        <p>
          {tab
            ? 'Closing this tab ends every pane in the tab.'
            : 'Closing “whip-xr” ends all its tabs and panes. This cannot be undone.'}
        </p>
      )}
      <div className="sim-row">
        <Action name="Cancel" kind="grow secondary" />
        <Action
          kind={'grow ' + (edit ? 'primary' : 'close')}
          name={edit ? 'Save' : tab ? 'Close' : 'Close space'}
        />
      </div>
    </Overlay>
  );
}

function Launcher() {
  const { history, current } = useContext(Replay);
  const pane = current.tap?.startsWith('Add pane');
  const agents = [
    'Shell',
    'Codex',
    'Claude Code',
    'OpenCode',
    'Pi',
    'Antigravity',
  ];
  const agent =
    history.filter(s => agents.includes(s.tap)).at(-1)?.tap || 'Codex';
  const path = history
    .filter(s => ['projects', 'docs'].includes(s.tap))
    .map(s => s.tap);
  const folder = ['/home/dev', ...path].join('/');
  const folders = demoFolders[folder] || [];
  return (
    <Overlay sheet>
      <div className="sim-row">
        <b>{pane ? 'Add pane' : 'New session'}</b>
        <Action name="Close session launcher">✕</Action>
      </div>
      <small>{pane && 'whip-xr · '}Cherusci</small>
      <Action name={'Choose agent, ' + agent} kind="sim-card">
        Agent　　 ◉ {agent}　⌄
      </Action>
      {current.tap.startsWith('Choose agent') ? (
        <div className="sim-group folders">
          {agents.map(a => (
            <Action key={a} name={a}>
              {a}
              {a === agent ? '　✓' : ''}
              {a !== 'Shell' &&
                !installed.includes(a.split(' ')[0].toLowerCase()) && (
                  <small>　Not detected</small>
                )}
            </Action>
          ))}
        </div>
      ) : (
        <>
          {!pane && (
            <div className="folders">
              <p>↑　{folder}</p>
              {folders.map(f => (
                <Action key={f} name={f}>
                  ▱　{f}　›
                </Action>
              ))}
              {!folders.length && 'No subfolders'}
            </div>
          )}
          <Action kind="primary" name={'Start ' + agent + ' here'} />
        </>
      )}
    </Overlay>
  );
}

function Settings({ form, expanded, platform }) {
  const { current } = useContext(Replay);
  if (form)
    return (
      <>
        <h3>‹　New host</h3>
        <div className="sim-card">
          <b>SSH destination</b>
          {['SSH host or IP', 'Port', 'SSH user'].map((name, i) => (
            <div key={name}>
              <small>{name}</small>
              <Field name={name} value={['studio.example', '22', 'dev'][i]} />
            </div>
          ))}
          <p>Password　　　 Private key</p>
          <Field name="SSH password" />
          <small>
            You can save this host now. Add a password or private key to
            connect.
          </small>
        </div>
        <div className="sim-card">
          Herdr　　 ●<hr />
          Advanced
          <hr />
          Appearance
        </div>
        <div className="sim-row">
          <Action name="Save host" kind="grow secondary" />
          <Action name="Connect" kind="grow primary" />
        </div>
      </>
    );
  const sections = current.controls
    .map(c => c.label)
    .filter(l =>
      /^(Notifications|Terminal|Security|Appearance|Herd|Saddle XR|Developer)(,|$)/.test(
        l,
      ),
    );
  return (
    <>
      <div className="sim-row">
        <b>‹　Settings</b>
        <Action name="Add host" kind="secondary">
          ＋ Add host
        </Action>
      </div>
      {[...new Set(sections)].map(label => {
        const [title, detail] = label.split(', ');
        const notifications = title === 'Notifications';
        return (
          <div className="sim-card" key={label}>
            <Action
              name={
                notifications && platform === 'ios'
                  ? 'Notifications, Persistent'
                  : label
              }
            >
              {title}　⌄
              <br />
              <small>{detail}</small>
            </Action>
            {expanded && notifications && (
              <>
                <p>Agent notifications　●</p>
                <p>Regular　　 Persistent</p>
                <p>Persistent alert duration　−　＋</p>
                <p>Test agent notification</p>
                <p>Change notification settings</p>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

function Terminal({ standalone }) {
  const { history, current } = useContext(Replay);
  const mode = standalone && history.filter(s => s.tap).at(-1)?.tap;
  const keyboard = mode === 'Keys' || mode === 'Compose';
  const command = history.find(s => s.type)?.type;
  const draft = history.find(s => s.field)?.text;
  return (
    <div className="sim-terminal">
      <pre className="grow">
        {standalone
          ? 'orchard ~/whip $ git status --short\n M src/components/TerminalScreen.tsx\n M src/lib/terminalInputMode.ts\norchard ~/whip $ npm run typecheck\n> tsc --noEmit\n✓ TypeScript check passed\norchard ~/whip $ '
          : current.tap === 'Start Shell here'
            ? 'cherusci ~/projects/docs $ '
            : 'orchard ~/docs $ '}
        {command && command + '/home/dev/whip\norchard ~/whip $ '}
        {mode === 'Keys' && <Field name={terminalInput} />}
      </pre>
      {mode === 'Compose' && (
        <div className="sim-compose">
          <Field name="Message or command…" value={draft} />
          <div>＋　　　　　　　　　{draft ? '↑' : '↵'}</div>
        </div>
      )}
      <div className="sim-row">
        <Action name="Hide keyboard">⌨︎╱</Action>
        <Action name="Keys">⌨</Action>
        <Action name="Compose">{draft ? '◯•' : '◯'}</Action>
        {keyboard ? (
          'CTRL　SHIFT　ESC　TAB'
        ) : (
          <Action name="Back to Spaces">←</Action>
        )}
      </div>
      {keyboard && (
        <div className="sim-keyboard">
          q w e r t y u i o p<br />a s d f g h j k l<br />⇧ z x c v b n m ⌫
          <br />
          123　　　　　↵
        </div>
      )}
    </div>
  );
}

function Browser({ menu }) {
  return (
    <>
      <h3>Saddle</h3>Enter an address or search below. Close this preview to
      discard its tabs.
      <div className="sim-row address">
        ◎　Search　▣　①<Action name="Open browser menu">⋮</Action>
      </div>
      {menu && (
        <Overlay sheet>
          <b>Browser menu</b>
          <p>←　　　 →　　　 ↻</p>
          <p>Open in browser ↗</p>
          <p>Settings</p>
          <Action name="Close browser">✕　Close browser</Action>
        </Overlay>
      )}
    </>
  );
}

function Glasses({ step }) {
  const up = step === 3;
  return (
    <>
      <h3>XR presentation</h3>
      <div className="sim-row">
        <span>Phone</span>
        <Action
          name="Glasses"
          kind={step ? 'primary grow' : 'secondary grow'}
        />
      </div>
      <p>{step ? 'Glasses' : 'Phone'} viewport</p>
      <pre className="sim-view">
        {up || !step
          ? '› npm test\n\nPASS　keyboard inset\nPASS　bottom angle behavior\n\n'
          : ''}
        {!up &&
          '› npm run typecheck\n\nTypeScript check passed\n\nWaiting for viewer input…'}
      </pre>
      <div className="sim-card">
        Head pitch　{up ? '+12°' : '−12°'}
        <hr />
        Bottom angle　{step >= 2 ? '−12°' : '0°'}
        <hr />
        Pan sensitivity　100%
        <div className="sim-row">
          <Action name="Set bottom here" />
          <Action kind="primary" name={up ? 'Look down' : 'Look up'} />
        </div>
      </div>
    </>
  );
}

function Screen({ id, step, platform }) {
  const { current } = useContext(Replay);
  switch (id) {
    case 'empty':
      return <Feed empty />;
    case 'main':
    case 'search':
      if (current.tap?.startsWith('Open ')) return <Terminal />;
      return (
        <>
          <Feed />
          {(current.longPress || current.tap?.startsWith('Close ')) && (
            <Editor tab={id === 'search'} />
          )}
        </>
      );
    case 'add':
      if (current.tap === 'Save host') return <Feed added />;
      return <Settings form={current.tap === 'Add host'} platform={platform} />;
    case 'settings':
      return <Settings expanded={step > 0} platform={platform} />;
    case 'launcher':
      if (current.tap?.startsWith('Start ')) return <Terminal />;
      return (
        <>
          <Feed single />
          {step > 0 && current.tap !== 'Back to Spaces' && <Launcher />}
        </>
      );
    case 'terminal':
      return <Terminal standalone />;
    case 'browser':
      return current.tap === 'Close browser' ? (
        <Feed />
      ) : (
        <Browser menu={step === 1} />
      );
    case 'xr':
      return <Glasses step={step} />;
    case 'notification':
      return (
        <div className="sim-tray">
          <p>Internet　　　 Bluetooth</p>
          <p>Flashlight　　 Modes</p>
          <div>
            <small>Saddle Journeys</small>
            <p>
              {current.hostCount} host connected · {current.disconnected}{' '}
              disconnected
              <br />
              {current.blocked} blocked sessions
              <br />
              Swipe away to pause monitoring
            </p>
          </div>
        </div>
      );
    default:
      throw new Error('Missing Storybook simulation for ' + id);
  }
}

export function Simulation({ flow, platform, step, onStep, scale = 1 }) {
  const current = flow.steps[step];
  const next = flow.steps[step + 1];
  return (
    <Replay.Provider
      value={{
        current,
        next,
        history: flow.steps.slice(0, step + 1),
        advance: () => onStep(step + 1),
      }}
    >
      <div
        data-simulation={platform}
        data-step={step}
        data-scale={scale}
        style={{ '--feed-target': feedTargetHeight(platform) + 'px' }}
        className="simulation"
      >
        <Screen key={step} id={flow.id} step={step} platform={platform} />
      </div>
    </Replay.Provider>
  );
}

export async function playJourney(
  { canvasElement, args, userEvent, step: test },
  platform,
) {
  const surface = canvasElement.querySelector(
    '[data-simulation="' + platform + '"]',
  );
  const { steps } = args.frames[platform];
  const feed = args.frames[platform].id === 'main';
  for (const [index, action] of steps.entries()) {
    await test(platform + ' · ' + action.action, async () => {
      const ui = within(surface);
      const folding = feed && action.tap?.includes(' window');
      const previousPositions = folding && measureFeed(surface, action.tap);
      if (index > 0) {
        const control = ui.getByLabelText(target(action));
        if (action.longPress) {
          await userEvent.pointer({ target: control, keys: '[MouseLeft>]' });
          await new Promise(resolve => setTimeout(resolve, 800));
          await userEvent.pointer({ target: control, keys: '[/MouseLeft]' });
        } else if (action.swipeLeft) {
          await userEvent.pointer([
            { target: control, coords: { x: 220 }, keys: '[MouseLeft>]' },
            { coords: { x: 40 } },
            '[/MouseLeft]',
          ]);
        } else if (action.type || action.field) {
          await userEvent.type(
            control,
            action.text || action.type.replace('\n', '{Enter}'),
          );
        } else if (action.tap) await userEvent.click(control);
        else throw new Error('Unsupported interaction: ' + action.action);
      }
      await expect(surface).toHaveAttribute('data-step', String(index));
      if (feed && (index === 0 || folding)) {
        await document.fonts.ready;
        const positions = measureFeed(surface, action.tap);
        if (folding)
          for (const [key, top] of Object.entries(positions)) {
            await expect(
              Math.abs(previousPositions[key] - top),
              key + ' · ' + action.tap,
            ).toBeLessThanOrEqual(1);
          }
      }
      if (action.expect)
        await expect(
          ui.queryByLabelText(action.expect) || ui.getByText(action.expect),
        ).toBeVisible();
      if (args.frames[platform].id === 'empty') {
        const scratch = ui.getByLabelText('scratch on Cherusci, No panes');
        await expect(within(scratch).getByText('No panes')).toBeVisible();
        await expect(scratch.querySelector('.fold')).toBeNull();
        await expect(surface.querySelectorAll('.sim-empty')).toHaveLength(1);
        await document.fonts.ready;
        measureFeed(surface);
        await expect(ui.getByText('No spaces')).toBeVisible();
        await expect(
          ui.getByLabelText('Add pane to scratch on Cherusci'),
        ).toBeVisible();
        await expect(ui.getByLabelText('New session on Orchard')).toBeVisible();
        await expect(
          ui.getByLabelText('Connect to Workshop'),
        ).toHaveTextContent('Connect');
        await expect(
          ui.queryByText('DISCONNECTED HOSTS'),
        ).not.toBeInTheDocument();
      }
      if (args.frames[platform].id === 'main' && index < 4) {
        if (index === 0) {
          const jumps = ui.getAllByLabelText(/^Jump to /);
          await expect(
            jumps.map(node => node.getAttribute('aria-label')),
          ).toEqual([
            'Jump to Needs you · 1',
            'Jump to Cherusci',
            'Jump to Orchard',
            'Jump to Offline · 3',
          ]);
          for (const jump of jumps)
            await expect(jump.querySelectorAll('svg')).toHaveLength(0);
          const nav = surface.querySelector('.sim-nav');
          const settings = ui.getByLabelText('Settings');
          await expect(nav).toContainElement(ui.getByLabelText('Open browser'));
          await expect(nav).not.toContainElement(settings);
          const right = settings.getBoundingClientRect().right;
          nav.scrollLeft = nav.scrollWidth;
          await expect(settings.getBoundingClientRect().right).toBe(right);
          nav.scrollLeft = 0;
        }
        const title = ui.getByLabelText(steps[1].tap);
        const panes = ui.queryAllByLabelText(
          /^Open (Check keyboard|Compare XR)/,
        );
        await expect(title).toBeVisible();
        await expect(panes).toHaveLength(index % 2 ? 0 : 2);
      }
      if (action.type)
        await expect(surface).toHaveTextContent('/home/dev/whip');
      if (action.field)
        await expect(ui.getByLabelText(action.field)).toHaveValue(action.text);
      if (action.showBackgroundNotification)
        await expect(surface).toHaveTextContent(
          action.blocked + ' blocked sessions',
        );
    });
  }
}
