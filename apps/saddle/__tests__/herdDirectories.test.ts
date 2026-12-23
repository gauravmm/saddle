import type { HerdQueueAgent } from '../src/herdQueue';
import { herdDirectories } from '../src/lib/herdDirectories';
import type { AgentStatus } from '../src/types';

function windowAt(cwd: string, status: AgentStatus, foreground?: string): HerdQueueAgent {
  return {
    hostId: 'host', hostLabel: 'Host', workspaceLabel: 'Workspace', tabLabel: 'Tab', primaryLabel: 'Window',
    agent: {
      cwd, foreground_cwd: foreground, agent_status: status,
      terminal_id: cwd + status, pane_id: 'pane', workspace_id: 'workspace',
      tab_id: 'tab', focused: false, revision: 1,
    },
  };
}

test('separates duplicate folder names, preserves shell paths and ranks attention within each directory', () => {
  const idle = windowAt('/dev/api/', 'idle', '/tmp/test');
  const done = windowAt('/work/api', 'done');
  const blocked = windowAt('/dev/api', 'blocked');
  const fallback = windowAt('', 'working', '/dev/web');
  const groups = herdDirectories([idle, done, fallback, blocked]);
  expect(groups.map(group => group.label)).toEqual(['dev/api', 'work/api', 'web']);
  expect(groups[0].items).toEqual([blocked, idle]);
  expect(groups[1].done).toBe(1);
});

test('Codex title activity only overrides missing or still-working display state', () => {
  const item = windowAt('/repo', 'working');
  item.agent.agent = 'codex';
  item.agent.terminal_title = '[ ! ] Action Required | Task | repo';
  item.coreHierarchy = { ancestors: [], depth: 0, descendantCount: 0, groupStatus: 'working', delegated: false };
  expect(herdDirectories([item])[0].blocked).toBe(1);
  item.agent.terminal_title = '⠼ Task | repo';
  expect(herdDirectories([item])[0].blocked).toBe(0);
  item.agent.terminal_title = '[ . ] Action Required | Task | repo';
  item.agent.agent = 'claude';
  expect(herdDirectories([item])[0].blocked).toBe(0);
  item.agent.agent = 'codex';
  item.agent.agent_status = item.coreHierarchy.groupStatus = 'done';
  expect(herdDirectories([item])[0].done).toBe(1);
});
