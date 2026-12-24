/* eslint-env browser */
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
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
import PanelLeft from 'lucide-react-native/icons/panel-left';
import PanelLeftClose from 'lucide-react-native/icons/panel-left-close';
import KeyboardOff from 'lucide-react-native/icons/keyboard-off';
import Keyboard from 'lucide-react-native/icons/keyboard';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Server from 'lucide-react-native/icons/server';
import Trash from 'lucide-react-native/icons/trash-2';
import Plus from 'lucide-react-native/icons/plus';
import Pin from 'lucide-react-native/icons/pin';
import Search from 'lucide-react-native/icons/search';
import terminalPalettes from '@/src/lib/terminalPalettes.json';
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

function Action({ name, children, kind = '', swipeable = false, onSelect }) {
  const { next, advance: replay } = useContext(Replay);
  const advance = onSelect || replay;
  const active = !!onSelect || target(next) === name;
  const down = useRef(null);
  const gesture = !onSelect && active && (next.longPress || next.swipeLeft);
  const content = (
    <Text
      style={{ color: 'inherit', fontSize: 'inherit', fontWeight: 'inherit' }}
    >
      {children || name}
    </Text>
  );
  // Keep the same DOM and metrics when the next guided step enables swiping.
  if (gesture || swipeable) {
    return (
      <div className={kind}>
        <button
          type="button"
          disabled={!active}
          aria-label={name}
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
              gesture &&
              start &&
              (next.longPress
                ? performance.now() - start.time >= 650
                : start.x - e.clientX >= 36)
            )
              advance();
          }}
          onClick={e => {
            if (!gesture || e.detail === 0) advance();
          }}
        >
          {content}
        </button>
      </div>
    );
  }
  return (
    <div className={kind}>
      <Button accessibilityLabel={name} disabled={!active} onPress={advance}>
        {content}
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
const docsTitle = tasksByHost.cherusci[2][1];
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

function PaneRow({ host, space, task, offline, compact, sidebar, shortcut }) {
  const { current, pins } = useContext(Replay);
  const [title, state, activity] = task;
  const name =
    (shortcut ? 'Open pinned ' : 'Open ') +
    title +
    ' terminal on ' +
    host +
    ', ' +
    (offline ? 'Offline, last known ' : '') +
    state +
    (activity ? ', ' + activity : '');
  const swipe = current.swipeLeft === name;
  return (
    <div
      className={'sim-row task ' + state + (swipe ? ' revealed' : '')}
      aria-current={
        sidebar &&
        sidebar.active.title === title &&
        sidebar.active.host === host
      }
    >
      <Action
        name={name}
        kind="grow"
        swipeable
        onSelect={sidebar && (() => sidebar.select({ host, space, title }))}
      >
        {title}
        <br />
        <small>
          ◉　{shortcut ? host + ':' + space : space}
          {activity && (
            <>
              <br />
              {activity}
            </>
          )}
        </small>
      </Action>
      <strong>{state}</strong>
      {state === 'Blocked' && !offline ? (
        <span className="pane-mark attention" aria-hidden />
      ) : (
        pins.includes(title) && (
          <span className="pane-mark" aria-hidden>
            <Pin size={13} color="currentColor" />
          </span>
        )
      )}
      {swipe && (
        <div className="sim-swipe">
          {compact && (
            <Action
              kind="sim-plus"
              name={'Add pane to ' + space + ' on ' + host}
            >
              <Plus size={18} color="currentColor" />
            </Action>
          )}
          <Action kind="close" name={'Close ' + title + ' tab'}>
            <Trash size={18} color="currentColor" />
          </Action>
        </div>
      )}
    </div>
  );
}

function SpacePicker({ empty }) {
  const host = 'Cherusci';
  const available = empty
    ? emptyWorkspaces.cherusci.map(name => [name, 0])
    : spaces
        .filter(([h]) => h === host)
        .map(([, name, entries]) => [name, entries.length]);
  return (
    <Overlay sheet>
      <b>{host}</b>
      <Action name="New session" kind="primary" />
      <h3>Add a pane to an existing space</h3>
      <div className="sim-group sim-picker">
        {available.map(([space, count]) => (
          <div key={space} className="space-picker-row">
            <Action name={'Add pane to ' + space + ' on ' + host}>
              <span>{space}</span>
              <small>
                {count
                  ? count + ' pane' + (count === 1 ? '' : 's')
                  : 'No panes'}
              </small>
            </Action>
            {!count && (
              <Action name={'Remove empty space ' + space}>
                <Trash size={17} color="#b3251b" />
              </Action>
            )}
          </div>
        ))}
      </div>
      <Action name="Cancel" />
    </Overlay>
  );
}

function Feed({ single, added, empty, sidebar }) {
  const { history, current, pins } = useContext(Replay);
  const query = history.find(
    s => s.field === 'Search spaces, hosts and paths',
  )?.text;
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
    : [...initialHosts.slice(hosts.length), ...(added ? ['Studio'] : [])];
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
          {[...hosts, ...disconnected].map(host => (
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
      {pins.length > 0 && (
        <div className="sim-group sim-pins">
          {spaces.flatMap(([host, space, tasks]) =>
            tasks
              .filter(([title]) => pins.includes(title))
              .map(task => (
                <PaneRow
                  key={task[0]}
                  host={host}
                  space={space}
                  task={task}
                  shortcut
                  sidebar={sidebar}
                />
              )),
          )}
        </div>
      )}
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
        const singles = groups.filter(([, , tasks]) => tasks.length === 1);
        const multi = groups.filter(([, , tasks]) => tasks.length > 1);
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
              {!offline && (
                <Action name={'New session or add pane on ' + host}>＋</Action>
              )}
            </div>
            {!singles.length && !multi.length && (
              <div className="sim-empty">No spaces</div>
            )}
            {!!singles.length && (
              <div className="sim-group sim-singles">
                {singles.map(([, space, [task]]) => (
                  <PaneRow
                    sidebar={sidebar}
                    key={space}
                    space={space}
                    task={task}
                    host={host}
                    offline={offline}
                    compact
                  />
                ))}
              </div>
            )}
            {multi.map(([, space, tasks]) => {
              const entries = query ? tasks.slice(0, 1) : tasks;
              const key = space + ' on ' + host;
              const status = entries[0]?.[1];
              const count =
                entries.length === 1 ? '1 window' : entries.length + ' windows';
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
                        <span className="sim-count">{entries.length}</span>
                        {!query && (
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
                      {entries.map(task => (
                        <PaneRow
                          sidebar={sidebar}
                          key={task[0]}
                          task={task}
                          host={host}
                          space={space}
                          offline={offline}
                        />
                      ))}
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
            {host === 'Build' && (
              <small aria-label="Last seen 1h 23m ago">
                {sidebar ? '1h 23m' : 'Last seen 1h 23m ago'}
              </small>
            )}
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
  const pane = current.tap?.match(/^Add pane to (.+) on Cherusci$/)?.[1];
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
      <small>{pane && pane + ' · '}Cherusci</small>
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

function Session({ platform, standalone, single }) {
  const { current, next, advance, pins } = useContext(Replay);
  const [expanded, expand] = useState(current.spacesVisible ?? true);
  const [other, select] = useState(null);
  if (platform !== 'android-unfolded')
    return <Terminal standalone={standalone} />;

  const home = pins.length
    ? { host: 'Cherusci', space: 'docs', title: docsTitle }
    : standalone
      ? { host: 'Orchard', space: 'whip', title: 'Shell' }
      : single
        ? { host: 'Cherusci', space: 'docs', title: 'docs' }
        : { host: 'Orchard', space: 'docs', title: tasksByHost.orchard[1][1] };
  const active = other ?? home;
  const sidebar = {
    active,
    select: pane =>
      select(
        pane.host === home.host && pane.title === home.title ? null : pane,
      ),
  };
  const label = expanded ? 'Hide Spaces' : 'Show Spaces';
  const Icon = expanded ? PanelLeftClose : PanelLeft;
  const sidebarControl = (
    <button
      aria-label={label}
      aria-expanded={expanded}
      onMouseDown={event => event.preventDefault()}
      onClick={() =>
        !other && next?.tap === label ? advance() : expand(!expanded)
      }
    >
      <Icon size={20} color="currentColor" />
    </button>
  );
  return (
    <div className="sim-workspace">
      <aside aria-label="Spaces" hidden={!expanded}>
        <Feed single={single} sidebar={sidebar} />
      </aside>
      <div className="sim-session">
        <div hidden={!!other} className="grow">
          <Terminal standalone={standalone} sidebarControl={sidebarControl} />
        </div>
        {other && (
          <Terminal sidebarControl={sidebarControl} pane={other}>
            <button onClick={() => select(null)}>Return to {home.title}</button>
          </Terminal>
        )}
      </div>
    </div>
  );
}

function Terminal({ standalone, sidebarControl, pane, children }) {
  const { history, current, pins } = useContext(Replay);
  const mode = standalone && history.filter(s => s.tap).at(-1)?.tap;
  const keyboard = mode === 'Keys' || mode === 'Compose';
  const command = standalone && history.find(s => s.type)?.type;
  const draft = standalone && history.find(s => s.field)?.text;
  return (
    <div className="sim-terminal">
      <pre className="grow">
        {standalone
          ? 'orchard ~/whip $ git status --short\n M src/components/TerminalScreen.tsx\n M src/lib/terminalInputMode.ts\norchard ~/whip $ npm run typecheck\n> tsc --noEmit\n✓ TypeScript check passed\norchard ~/whip $ '
          : pane
            ? pane.host.toLowerCase() + ' ~/' + pane.space + ' $ '
            : pins.length
              ? 'cherusci ~/docs $ '
              : current.tap === 'Start Shell here' || current.checkpoint === 'shells'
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
      <div className="sim-row sim-key-strip">
        {sidebarControl}
        <div className="sim-modes">
          <Action name="Hide keyboard" kind={!keyboard ? 'selected' : ''}>
            <KeyboardOff size={18} color="currentColor" />
          </Action>
          <Action name="Keys" kind={mode === 'Keys' ? 'selected' : ''}>
            <Keyboard size={18} color="currentColor" />
          </Action>
          <Action name="Compose" kind={mode === 'Compose' ? 'selected' : ''}>
            <MessageCircle size={18} color="currentColor" />
            {draft && mode !== 'Compose' && <span className="sim-draft" />}
          </Action>
        </div>
        {children || (keyboard && 'CTRL　SHIFT　ESC　TAB')}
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
  const { current, pins } = useContext(Replay);
  switch (id) {
    case 'pins':
      if (current.tap?.startsWith('Open pinned '))
        return <Session platform={platform} />;
      return (
        <>
          <Feed />
          {(current.longPress || current.tap === 'Pin agent') && (
            <Overlay sheet>
              <div className="sim-row">
                <div className="grow">
                  <b>{docsTitle}</b>
                  <br />
                  <small>Codex · docs · Cherusci</small>
                </div>
                <Action name="Close">×</Action>
              </div>
              <Action name="Pin agent">
                <span className="sim-row">
                  <Pin size={17} />
                  <span className="grow">Pin agent</span>
                  <span
                    className="pin-track"
                    data-checked={pins.includes(docsTitle)}
                  />
                </span>
              </Action>
              <Action name="Edit space">Edit space ›</Action>
              <Action name="Close space" kind="danger" />
            </Overlay>
          )}
        </>
      );
    case 'empty':
      return (
        <>
          <Feed empty />
          {current.tap?.startsWith('New session or add pane') && (
            <SpacePicker empty />
          )}
        </>
      );
    case 'main':
    case 'search':
      if (current.tap?.startsWith('Open '))
        return <Session platform={platform} />;
      return (
        <>
          <Feed />
          {current.tap?.startsWith('Add pane to ') && <Launcher />}
          {(current.longPress ||
            current.tap === 'Close space' ||
            current.tap?.endsWith(' tab')) && <Editor tab={id === 'search'} />}
        </>
      );
    case 'add':
      if (current.tap === 'Save host') return <Feed added />;
      return <Settings form={current.tap === 'Add host'} platform={platform} />;
    case 'settings':
      return <Settings expanded={step > 0} platform={platform} />;
    case 'launcher':
      if (current.checkpoint === 'shells') return (
        <>
          <Session platform={platform} single />
          <Overlay>
            <div className="sim-row"><strong className="grow">Shells</strong><Action name="Back to Spaces" /><Action name="Close">×</Action></div>
            <p>Shell　＋</p>
          </Overlay>
        </>
      );
      if (current.tap?.startsWith('Start '))
        return <Session platform={platform} single />;
      return (
        <>
          <Feed single />
          {current.tap?.startsWith('New session or add pane') ? (
            <SpacePicker />
          ) : (
            step > 0 && current.tap !== 'Back to Spaces' && <Launcher />
          )}
        </>
      );
    case 'terminal':
      return <Session platform={platform} standalone />;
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
  const history = flow.steps.slice(0, step + 1);
  const pins = flow.id === 'pins' ? [blockedTitle] : [];
  if (history.some(action => action.tap === 'Pin agent')) pins.push(docsTitle);
  return (
    <Replay.Provider
      value={{
        current,
        next,
        history,
        pins,
        advance: () => onStep(step + 1),
      }}
    >
      <div
        data-simulation={platform}
        data-step={step}
        data-scale={scale}
        style={{
          '--feed-target': feedTargetHeight(platform) + 'px',
          // Journey devices record in light mode. XR has a separate black canvas.
          '--terminal-canvas': terminalPalettes.light.canvas,
          '--terminal-panel': terminalPalettes.light.panel,
          '--terminal-surface': terminalPalettes.light.surface,
          '--terminal-text': terminalPalettes.light.text,
          '--terminal-muted': terminalPalettes.light.muted,
          '--terminal-blocked': terminalPalettes.light.error,
        }}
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
              key + ' · step ' + index + ' · ' + action.tap,
            ).toBeLessThanOrEqual(1);
          }
      }
      if (action.expect)
        await expect(
          ui.queryByLabelText(action.expect) || ui.getByText(action.expect),
        ).toBeVisible();
      if (args.frames[platform].id === 'pins' && action.tap === 'Close') {
        const shortcuts = surface.querySelector('.sim-pins');
        await expect(shortcuts).toHaveTextContent('Cherusci:docs');
        await expect(shortcuts.querySelectorAll('.attention')).toHaveLength(1);
        await expect(shortcuts.querySelectorAll('.pane-mark svg')).toHaveLength(
          1,
        );
        await expect(ui.getByLabelText('Jump to Needs you · 1')).toBeVisible();
        await expect(
          ui.getByLabelText(/^Open Update quick start guide/),
        ).toBeVisible();
      }
      if (args.frames[platform].id === 'empty') {
        await expect(
          surface.querySelectorAll('.sim-space, .sim-singles'),
        ).toHaveLength(0);
        await expect(surface.querySelectorAll('.sim-empty')).toHaveLength(2);
        if (index === 0) {
          await document.fonts.ready;
          measureFeed(surface);
          await expect(ui.queryByText('scratch')).toBeNull();
        } else {
          await expect(
            ui.getByLabelText('Add pane to scratch on Cherusci'),
          ).toBeVisible();
          await expect(
            ui.getByLabelText('Remove empty space scratch'),
          ).toBeVisible();
        }
        await expect(
          ui.getByLabelText('New session or add pane on Orchard'),
        ).toBeVisible();
        await expect(
          ui.getByLabelText('Connect to Workshop'),
        ).toHaveTextContent('Connect');
        await expect(
          ui.queryByText('DISCONNECTED HOSTS'),
        ).not.toBeInTheDocument();
      }
      if (feed && index === 0) {
        await expect(
          Array.from(
            surface.querySelectorAll('.sim-singles'),
            list => list.children.length,
          ),
        ).toEqual([1, 3]);
        await expect(
          ui.queryByLabelText('Add pane to docs on Cherusci'),
        ).toBeNull();
      }
      if (feed && action.swipeLeft) {
        const add = ui.getByLabelText('Add pane to docs on Cherusci');
        const close = ui.getByLabelText(/^Close .+ tab$/);
        await expect(add).toBeVisible();
        await expect(close).toBeVisible();
        await expect(close.getBoundingClientRect().width).toBe(
          add.getBoundingClientRect().width,
        );
      }
      if (feed && index < 4) {
        if (index === 0) {
          const jumps = ui.getAllByLabelText(/^Jump to /);
          await expect(
            jumps.map(node => node.getAttribute('aria-label')),
          ).toEqual([
            'Jump to Needs you · 1',
            'Jump to Cherusci',
            'Jump to Orchard',
            'Jump to Build',
            'Jump to Workshop',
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
