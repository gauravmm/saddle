import type { HerdHostQueue, HerdQueueAgent } from '../src/herdQueue';
import { herdSpaces } from '../src/lib/herdSpaces';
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

const host: HerdHostQueue = {
  id: 'host', label: 'Host', address: 'server', connected: true, running: true,
  refreshing: false, agents: [], workspaces: [], tabs: [],
};

test('uses workspace IDs and server order despite duplicate labels, paths and changing pane directories', () => {
  const queue = {
    ...host,
    workspaces: ['a', 'empty', 'b'].map((id, number) => ({
      workspace_id: id, label: 'Same', number, focused: false, active_tab_id: '',
      agent_status: 'idle' as const, pane_count: 0, tab_count: 0,
    })),
    tabs: ['first', 'last'].map((id, number) => ({
      workspace_id: 'a', tab_id: id, label: id, number, focused: false,
      pane_count: 1, agent_status: 'idle' as const,
    })),
  };
  const first = windowAt('/repo', 'idle', '/tmp/test');
  const last = windowAt('/other', 'done');
  const blocked = windowAt('/repo', 'blocked');
  Object.assign(first.agent, { workspace_id: 'a', tab_id: 'first' });
  Object.assign(last.agent, { workspace_id: 'a', tab_id: 'last' });
  blocked.agent.workspace_id = 'b';
  blocked.corePinned = true;
  const partial = windowAt('/repo', 'working');
  const groups = herdSpaces(queue, [partial, blocked, last, first]);
  expect(groups.map(group => group.id)).toEqual(['a', 'b', 'workspace']);
  expect(groups[0]).toMatchObject({ label: 'Same', items: [first, last], done: 1 });
  expect(groups[1]).toMatchObject({ label: 'Same', items: [blocked], blocked: 1 });
  expect(groups[2].items).toEqual([partial]);
  expect(herdSpaces(queue, [first], [first, last])[0].count).toBe(2);
  queue.workspaces[0].pane_count = 3;
  expect(herdSpaces(queue, [first])[0].count).toBe(3);
  expect(herdSpaces(queue, [blocked]).map(group => group.id)).toEqual(['b']);
});

test('Codex title activity only overrides missing or still-working display state', () => {
  const item = windowAt('/repo', 'working');
  item.agent.agent = 'codex';
  item.agent.terminal_title = '[ ! ] Action Required | Task | repo';
  item.coreHierarchy = { ancestors: [], depth: 0, descendantCount: 0, groupStatus: 'working', delegated: false };
  expect(herdSpaces(host, [item])[0].blocked).toBe(1);
  item.agent.terminal_title = '⠼ Task | repo';
  expect(herdSpaces(host, [item])[0].blocked).toBe(0);
  item.agent.terminal_title = '[ . ] Action Required | Task | repo';
  item.agent.agent = 'claude';
  expect(herdSpaces(host, [item])[0].blocked).toBe(0);
  item.agent.agent = 'codex';
  item.agent.agent_status = item.coreHierarchy.groupStatus = 'done';
  expect(herdSpaces(host, [item])[0].done).toBe(1);
});
