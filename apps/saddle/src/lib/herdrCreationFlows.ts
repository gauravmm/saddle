import type { HostRuntimeConnection, RuntimeAgentKind } from 'react-native-saddle-ssh';

// workspace.create already starts a shell. Target that exact pane, then read
// its replacement terminal identity before opening it on the handset.
export async function launchFolder(
  runtime: Pick<HostRuntimeConnection, 'requestHerdrApi' | 'status'>,
  cwd: string,
  choice: RuntimeAgentKind | 'shell',
) {
  const generation = runtime.status().generation;
  const created = await runtime.requestHerdrApi({
    method: 'workspace.create',
    params: { label: cwd.split('/').pop() || '/', cwd, focus: true },
  });
  if (created.type !== 'workspace_created') throw new Error('Could not create the space');
  const paneId = created.root_pane.pane_id;
  const checkConnection = () => {
    if (runtime.status().generation !== generation) throw new Error('Connection changed');
  };
  try {
    checkConnection();
    if (choice === 'shell') return created.root_pane;
    const started = await runtime.requestHerdrApi({
      method: 'agent.start',
      params: { pane_id: paneId, kind: choice },
    });
    if (started.type !== 'agent_started') throw new Error('Agent start was not confirmed');
    checkConnection();
    const result = await runtime.requestHerdrApi({ method: 'pane.get', params: { pane_id: paneId } });
    if (result.type !== 'pane_info') throw new Error('Could not find the new terminal');
    checkConnection();
    return result.pane;
  } catch (error) {
    throw new Error(`Created “${created.workspace.label}”. Check the session in the feed. ${String(error)}`);
  }
}
