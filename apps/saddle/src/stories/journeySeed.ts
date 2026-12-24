import type { AgentStatus } from '../types';

export const agents = ['codex', 'claude', 'pi'];

export const demoFolders: Record<string, string[]> = {
  '/': ['home', 'opt', 'var'],
  '/home': ['dev'],
  '/home/dev': ['Downloads', 'projects', 'scratch'],
  '/home/dev/projects': ['api-server', 'docs', 'whip-xr'],
  '/home/dev/projects/whip-xr': ['apps', 'packages', 'rust', 'tools'],
};
export const initialHosts = [
  'Cherusci',
  'Orchard',
  'Build',
  'Workshop',
];

type DemoTask = readonly [
  workspace: string,
  label: string,
  status: AgentStatus,
  agent: string,
  activity?: string,
];

export const tasksByHost: Record<string, readonly DemoTask[]> = {
  cherusci: [
    ['whip-xr', 'Check keyboard & XR viewport', 'blocked', 'codex', 'Approve npm test -- viewport?'],
    ['whip-xr', 'Compare XR pitch dead-zone', 'working', 'pi'],
    ['docs', 'Update quick start guide', 'idle', 'codex'],
  ],
  orchard: [
    ['herdr-core', 'Regenerate OpenRPC client', 'working', 'claude'],
    ['docs', 'Publish release notes', 'done', 'claude'],
    ['api-server', 'Review database migration', 'idle', ''],
  ],
};
