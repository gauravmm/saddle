'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const { check } = require('./check-adaptive-ui.cjs');

function violations(shell = '', changes = {}) {
  const screens = {
    'App.tsx': '<AppShell/>',
    'src/components/AppShell.tsx': `
      const {sidebarWidth: size, toggleSidebar} = useSpacesSidebar();
      const split = immersive && size > 0;
      <HerdScreen sidebarWidth={split ? size : undefined}/>;
      <LiveSessionView sidebar={toggleSidebar ? {width: size, toggle: toggleSidebar} : undefined}/>;
      ${shell}`,
    'src/components/LiveSessionView.tsx': '<SessionScreen sidebar={sidebar}/>',
    'src/components/SessionScreen.tsx': '<TerminalScreen sidebarWidth={sidebar?.width}/>',
    'src/components/TerminalScreen.tsx': '<><TerminalRendererHost/><MessageComposer/></>',
    'src/components/TerminalRendererHost.tsx': '<NativeTerminalInput/>',
    ...changes,
  };
  const options = { noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => Object.hasOwn(screens, name)
    ? ts.createSourceFile(name, screens[name], ts.ScriptTarget.Latest, true) : undefined;
  const program = ts.createProgram(Object.keys(screens), options, host);
  assert.deepEqual(program.getSyntacticDiagnostics(), []);
  return check(program, process.cwd()).join('\n');
}

test('shared actions allow layout, accessibility, sidebar controls and selection indicators', () => {
  assert.equal(violations(`
    const visible = split || active;
    if (connected) refresh();
    function common(split) { if (split) notify(); }
    <View style={visible ? sidebarStyle : normal} pointerEvents={visible ? 'auto' : 'none'}>
      {split && <Button onPress={hapticPress(sidebar.toggle)}><Text>{t('collapse')}</Text></Button>}
      <AgentRow selected={split && id === paneId} onPress={openPane}/>
    </View>;
  `), '');
});

test('the terminal sidebar control can toggle Spaces but cannot change input behavior', () => {
  const session = 'src/components/SessionScreen.tsx';
  const terminal = 'src/components/TerminalScreen.tsx';
  const control = handler => `<TerminalScreen sidebarControl={sidebar && <Button onPress={${handler}}/>}/>`;
  assert.equal(violations('', {
    [session]: control('hapticPress(sidebar.toggle)'),
    [terminal]: '<>{sidebarControl}<TerminalRendererHost/><MessageComposer/></>',
  }), '');
  assert.match(violations('', {[session]: control('sendInput')}), /Keep behavior shared/);
  assert.match(violations('', {
    [terminal]: '<><TerminalRendererHost/><MessageComposer onSend={sidebarControl ? a : b}/></>',
  }), /Keep behavior shared/);
});

test('requires exactly one production mount of each screen, even through aliases', () => {
  assert.match(violations('<HerdScreen/>'), /one shared <HerdScreen>/);
  assert.match(violations("import {LiveSessionView as Extra} from './deferredScreens'; <Extra/>"), /one shared <LiveSessionView>/);
  assert.match(violations('const Extra = HerdScreen; <Extra/>'), /one shared <HerdScreen>/);
  assert.match(violations('', {'src/components/SessionScreen.tsx': '<Other/>'}), /Missing shared <TerminalScreen>/);
  assert.match(violations('<TerminalScreen/>', {'src/components/SessionScreen.tsx': ''}), /one shared <TerminalScreen>/);
});

test('alternate screens and behavior props cannot vary by sidebar or window size', () => {
  for (const code of [
    '<View>{split && <OtherFeed/>}</View>',
    'const alternate = <OtherFeed/>; <View>{split && alternate}</View>',
    'const SidebarIcon = split ? AlternateScreen : Button; <SidebarIcon/>',
    'const Screen = split ? TabletTerminal : PhoneTerminal; <Screen/>',
    'const {width} = useWindowDimensions(); if (width >= 640) return <Alternate/>;',
    '<Button onPress={split ? launch : reconnect}/>',
    '<View>{split && <Button onPress={sendInput}/>}</View>',
    '<View>{split && <Button {...handlers}/>}</View>',
    'const show = split && ready; <Session visible={show}/>',
  ]) assert.ok(violations(code), code);
});

test('merged, reordered or inverted guards and early returns cannot hide side effects', () => {
  for (const code of [
    'if (connected && split) { startSession(); sendInput(); }',
    'if (split && connected) startSession();',
    'if (!split) return; dismissNotifications();',
    'switch (size) { case 0: sendInput(); }',
    'const enabled = Boolean(split); enabled && notify();',
    'const value = split ? sendInput() : undefined;',
    'const fire = split ? notify : noop; fire();',
    'const config = {split}; if (config.split) notify();',
    'if (props["sidebarWidth"]) notify();',
    'const render = () => { if (visible) notify(); }; const visible = split;',
  ]) assert.ok(violations(code), code);
});

test('rejects a helper call at the adaptive boundary regardless of its implementation', () => {
  const prefix = `
    function action() { sessions.close(); }
    const alias = action;
    const forward = () => alias();
  `;
  assert.equal(violations(prefix + 'if (connected) forward();'), '');
  assert.match(violations(prefix + '<View style={split ? forward() : regular}/>'), /Move forward/);
  assert.match(violations(prefix + 'const content = split && alias();'), /Move alias/);
  assert.match(violations(prefix + 'const found = split && sessions.some(alias);'), /Keep behavior shared/);
  assert.match(violations("import { run } from './actions'; const label = split && run();"), /Move run/);
});

test('checks the sidebar hook, row selection and terminal input paths too', () => {
  for (const [file, text] of [
    ['hooks/useSpacesSidebar.ts', 'if (available) sendInput();'],
    ['components/HerdScreen.tsx', 'function Row({selected}) { if (selected) notify(); }'],
    ['components/TerminalScreen.tsx', '<><TerminalRendererHost/><MessageComposer onSend={sidebarWidth ? a : b}/></>'],
    ['services/alerts.ts', 'if (sidebar) cancelNotification();'],
  ]) assert.ok(violations('', {['src/' + file]: text}), file);
});
