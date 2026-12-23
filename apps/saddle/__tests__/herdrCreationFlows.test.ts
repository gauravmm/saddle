import { launchFolder } from '../src/lib/herdrCreationFlows';
import { runWithInFlightGuard } from '../src/lib/inFlightSubmission';

function remote() {
  return {
    status: jest.fn().mockReturnValue({ generation: 1 }),
    requestHerdrApi: jest.fn().mockResolvedValueOnce({
      type: 'workspace_created', workspace: { label: 'docs' }, root_pane: { pane_id: 'p1', terminal_id: 'shell' },
    }),
  };
}

test('a shell uses the pane created with the folder and never starts another process', async () => {
  const runtime = remote();
  await expect(launchFolder(runtime, '/', 'shell')).resolves.toMatchObject({ terminal_id: 'shell' });
  expect(runtime.requestHerdrApi).toHaveBeenCalledTimes(1);
  expect(runtime.requestHerdrApi).toHaveBeenCalledWith({
    method: 'workspace.create', params: { label: '/', cwd: '/', focus: true },
  });
});

test('a typed agent launch targets the new pane and opens its replacement terminal', async () => {
  const runtime = remote();
  const cwd = "/work/Dev's $(test)/docs";
  const pane = { pane_id: 'p1', terminal_id: 'replacement' };
  runtime.requestHerdrApi.mockResolvedValueOnce({ type: 'agent_started' }).mockResolvedValueOnce({ type: 'pane_info', pane });
  await expect(launchFolder(runtime, cwd, 'codex')).resolves.toBe(pane);
  expect(runtime.requestHerdrApi.mock.calls).toEqual([
    [{ method: 'workspace.create', params: { label: 'docs', cwd, focus: true } }],
    [{ method: 'agent.start', params: { pane_id: 'p1', kind: 'codex' } }],
    [{ method: 'pane.get', params: { pane_id: 'p1' } }],
  ]);
});

test.each(['shell', 'pi'] as const)('reconnecting during creation stops a stale %s launch', async choice => {
  const runtime = remote();
  runtime.status.mockReturnValueOnce({ generation: 0 });
  await expect(launchFolder(runtime, '/docs', choice)).rejects.toThrow('Connection changed');
  expect(runtime.requestHerdrApi).toHaveBeenCalledTimes(1);
});

test('an agent failure identifies the created space and never retries creation', async () => {
  const runtime = remote();
  runtime.requestHerdrApi.mockRejectedValueOnce(new Error('missing executable'));
  await expect(launchFolder(runtime, '/docs', 'pi')).rejects.toThrow(/Created “docs”.*missing executable/);
  expect(runtime.requestHerdrApi).toHaveBeenCalledTimes(2);
});

test('a synchronous in-flight guard rejects duplicate save presses', async () => {
  const guard = { current: false };
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const create = jest.fn(() => pending);

  const first = runWithInFlightGuard(guard, create);
  const duplicate = runWithInFlightGuard(guard, create);

  await expect(duplicate).resolves.toBe(false);
  expect(create).toHaveBeenCalledTimes(1);
  finish();
  await expect(first).resolves.toBe(true);
});
