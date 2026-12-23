import type { HerdQueueAgent } from '../herdQueue';
import { agentStatusPriority } from './agentStatusPriority';
import { paneDisplayStatus } from './agentChatSession';

export function herdStatus(item: HerdQueueAgent) {
  const group = item.coreHierarchy?.groupStatus;
  const pane = paneDisplayStatus(item.agent);
  return pane === 'blocked' || !group || group === item.agent.agent_status ? pane : group;
}

function compare(a: HerdQueueAgent, b: HerdQueueAgent) {
  return Number(!!b.corePinned) - Number(!!a.corePinned)
    || agentStatusPriority(herdStatus(a)) - agentStatusPriority(herdStatus(b));
}

// Keep the shell anchored to its directory while a foreground tool changes cwd.
export function herdDirectories(agents: readonly HerdQueueAgent[]) {
  const groups = new Map<string, HerdQueueAgent[]>();
  for (const item of agents) {
    const cwd = item.agent.cwd || item.agent.foreground_cwd || '';
    const path = cwd.replace(/\/+$/, '') || (cwd ? '/' : '');
    const group = groups.get(path);
    if (group) group.push(item);
    else groups.set(path, [item]);
  }
  const paths = [...groups.keys()];
  return paths.map(path => {
    const items = groups.get(path)!.sort(compare);
    const parts = path.split('/');
    let label = parts.pop() || path;
    while (parts.length && paths.some(other => other !== path && (other === label || other.endsWith('/' + label)))) {
      label = parts.pop()! + '/' + label;
    }
    return {
      path, label, items,
      blocked: items.filter(item => herdStatus(item) === 'blocked').length,
      done: items.filter(item => herdStatus(item) === 'done').length,
    };
  }).sort((a, b) => compare(a.items[0], b.items[0]));
}
