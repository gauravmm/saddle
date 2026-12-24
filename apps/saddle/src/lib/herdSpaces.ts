import type { HerdHostQueue, HerdQueueAgent } from '../herdQueue';
import { paneDisplayStatus } from './paneStatus';

export function herdStatus(item: HerdQueueAgent) {
  // Delegates have their own rows. Counting the group again on a parent
  // would report one blocked pane twice.
  return paneDisplayStatus(item.agent);
}

// Seed from Herdr so empty spaces, duplicate labels and server order survive.
// During a partial refresh a pane may arrive before its workspace metadata.
export function herdSpaces(queue: HerdHostQueue, rows: readonly HerdQueueAgent[], searching: boolean) {
  const group = (id: string, label: string) => ({ id, label, items: [] as HerdQueueAgent[], blocked: 0, done: 0 });
  const spaces = new Map(queue.workspaces.map(({ workspace_id: id, label }) => [id, group(id, label)]));
  const tabOrder = new Map(queue.tabs.map((tab, index) => [tab.tab_id, index]));
  for (const row of rows) {
    if (row.hostId !== queue.id) continue;
    const id = row.agent.workspace_id;
    let space = spaces.get(id);
    if (!space) {
      space = group(id, row.workspaceLabel || id);
      spaces.set(id, space);
    }
    space.items.push(row);
    const status = herdStatus(row);
    if (status === 'blocked' || status === 'done') space[status]++;
  }
  const result = [...spaces.values()].filter(space => !searching || space.items.length);
  const rank = (row: HerdQueueAgent) => tabOrder.get(row.agent.tab_id) ?? queue.tabs.length;
  for (const space of result) space.items.sort((a, b) => rank(a) - rank(b));
  return result;
}
