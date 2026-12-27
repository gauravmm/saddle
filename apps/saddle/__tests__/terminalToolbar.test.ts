import { defaultToolbar, toolbarLabel, visibleToolbar } from '../src/lib/terminalToolbar';

test('editable defaults preserve agent shortcuts without exposing them on shells', () => {
  const layout = defaultToolbar();
  const shortcuts = (agent?: string) => visibleToolbar(layout, 'keys', agent)
    .filter(item => item.mods.length).map(toolbarLabel);
  expect(shortcuts('codex')).toEqual(['Shift+←']);
  expect(shortcuts('agy')).toEqual(['Alt+m']);
  expect(shortcuts()).toEqual([]);
});

test('filters pins in both sections while respecting explicit divider placement and compose actions', () => {
  const layout = defaultToolbar();
  layout.hidden = [{ id: 'custom', key: 'x', mods: ['ctrl'], pins: ['shell'] }];
  layout.tools = [
    { id: 'files', key: 'files', mods: [], pins: ['pi', 'codex'] },
    { id: 'divider', key: 'divider', mods: [], pins: ['pi'] },
    { id: 'attach', key: 'attach', mods: [], pins: [] },
  ];
  expect(visibleToolbar(layout, 'hidden', null).map(toolbarLabel)).toEqual(['Ctrl+x', 'Attach']);
  expect(visibleToolbar(layout, 'hidden', 'pi')).toEqual(layout.tools);
  expect(visibleToolbar(layout, 'compose', 'codex').map(toolbarLabel)).toEqual(['Esc', 'Files']);
});

test('the first edit starts from the learned order without changing reset defaults', () => {
  const layout = defaultToolbar({ enter: 3, github: 2 });
  expect(layout.full[0].key).toBe('enter');
  expect(layout.tools[1].key).toBe('github');
  expect(defaultToolbar().full[0].key).toBe('esc');
  expect(defaultToolbar().tools[1].key).toBe('paste');
});
