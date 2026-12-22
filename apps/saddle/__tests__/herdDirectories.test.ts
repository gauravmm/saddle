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
