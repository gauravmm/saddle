import {
  orderByAgentStatusPriority,
  paneRows,
  tabAgentStateChangeSequence,
} from '../src/herdQueue';
import type { AgentInfo, TabInfo } from '../src/types';

test('orders attention statuses before running and idle statuses', () => {
  const statuses = ['idle', 'working', 'done', 'unknown', 'blocked'] as const;
  expect(orderByAgentStatusPriority(statuses, status => status)).toEqual([
    'blocked', 'done', 'working', 'idle', 'unknown',
  ]);
  expect(statuses).toEqual(['idle', 'working', 'done', 'unknown', 'blocked']);
});

test('orders equal statuses by the most recent native state change', () => {
  const agents = [
    { id: 'old', status: 'idle', sequence: 105 },
    { id: 'new', status: 'idle', sequence: 379 },
    { id: 'missing', status: 'idle', sequence: undefined },
  ] as const;
  expect(orderByAgentStatusPriority(
    agents,
    item => item.status,
    item => item.sequence,
  ).map(item => item.id)).toEqual(['new', 'old', 'missing']);
});

test('uses the newest matching agent state change for an aggregate tab', () => {
  const tab = {
    tab_id: 'tab-1', workspace_id: 'workspace-1', number: 1, label: 'Build',
    focused: false, pane_count: 2, agent_status: 'working',
  } satisfies TabInfo;
  const base = {
    terminal_id: 'terminal-1', pane_id: 'pane-1', tab_id: 'tab-1',
    workspace_id: 'workspace-1', agent_status: 'working', focused: false,
    revision: 1,
  } satisfies AgentInfo;
  expect(tabAgentStateChangeSequence(tab, [
    { ...base, state_change_seq: 105 },
    { ...base, pane_id: 'pane-2', state_change_seq: 379 },
    { ...base, pane_id: 'pane-3', agent_status: 'blocked', state_change_seq: 500 },
  ])).toBe(379);
});

test('every pane is reachable, even when programs share a terminal or tab metadata is missing', () => {
  const shell = {
    tab_id: 'tab', terminal_id: 't1', pane_id: 'pane', workspace_id: 'space',
    agent_status: 'idle', focused: true, revision: 1,
  } satisfies AgentInfo;
  const agent = { ...shell, terminal_id: 'agent', pane_id: 'other', agent: 'codex' };
  const host = {
    id: 'machine', address: 'server', label: 'Machine', connected: true,
    running: true, refreshing: false, agents: [agent], workspaces: [],
    tabs: [{ ...shell, number: 1, label: 'Project', pane_count: 4 }],
  };
  const ranked = {
    hostId: host.id, hostLabel: host.label, workspaceLabel: 'space', primaryLabel: 'Project',
    tabLabel: 'Project', agent, corePinned: true,
  };
  const result = paneRows(host, [
    shell, agent, { ...shell, pane_id: 'second-view' },
    { ...agent, pane_id: 'another-view' },
    { ...shell, pane_id: 'missing', terminal_id: 'orphan', tab_id: 'gone', label: 'vim' },
  ], [ranked]);
  expect(result.map(row => [row.agent.pane_id, row.tabLabel, row.paneLabel, row.corePinned])).toEqual([
    ['pane', 'Project', '1/4', undefined],
    ['other', 'Project', '2/4', true],
    ['second-view', 'Project', '3/4', undefined],
    ['another-view', 'Project', '4/4', true],
    ['missing', 'vim', undefined, undefined],
  ]);
  // A fresh snapshot can still contain both indirect shell and ranked agent rows.
  const indirect = { ...host, hiddenPaneIds: ['pane', 'other'] };
  expect(paneRows(indirect, [shell, agent], [ranked])).toEqual([]);
  expect(paneRows(host, [shell, agent], [ranked])).toHaveLength(2);
  const core = { ...host, pinnedTerminals: ['t1'] };
  expect(paneRows(core, [shell, { ...shell, pane_id: 'vim', terminal_id: 'editor' }], [])
    .map(row => row.corePinned)).toEqual([true, false]);
  expect(paneRows({ ...core, hiddenPaneIds: ['pane'] }, [shell], [])).toEqual([]);
  const cached = { ...shell, state_labels: { 'herdr.pinned': '1' } };
  expect(paneRows({ ...host, connected: false }, [cached], [])[0].corePinned).toBe(true);
  expect(paneRows({ ...host, pinnedTerminals: [] }, [cached], [])[0].corePinned).toBe(false);
  expect(host.agents).toEqual([agent]);
});
