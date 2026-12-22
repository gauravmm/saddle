import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState, type AppStateStatus } from 'react-native';
import { setSshWorkflowLocked } from 'react-native-saddle-ssh/src/sshWorkflows';

import { useApplicationSecurity } from '../src/hooks/useApplicationSecurity';
import { authenticateAppAccess } from '../src/services/appAuthentication';

jest.mock('react-native-css-interop/jsx-runtime', () => jest.requireActual('react/jsx-runtime'));
jest.mock('../src/services/appAuthentication', () => ({
  authenticateAppAccess: jest.fn(),
  isAppAuthenticationCancellation: jest.fn(() => false),
  recordAppAuthenticationFailure: jest.fn(),
}));

interface Prompt {
  resolve: () => void;
  reject: (error: Error) => void;
}

const prompts: Prompt[] = [];
let changeAppState!: (state: AppStateStatus) => void;
let security!: ReturnType<typeof useApplicationSecurity>;
let renderer: ReactTestRenderer | undefined;

interface HarnessProps {
  biometricOnResume: boolean;
  preferencesLoaded: boolean;
}

function Harness({ biometricOnResume, preferencesLoaded }: HarnessProps) {
  security = useApplicationSecurity({
    preferencesLoaded,
    biometricForKeys: false,
    biometricOnResume,
    onBiometricForKeysChange: jest.fn(),
    onBiometricOnResumeChange: jest.fn(),
    biometricUnavailableTitle: 'unavailable',
    biometricUnavailableMessage: () => 'unavailable',
  });
  return null;
}

async function mount(props: HarnessProps) {
  await act(async () => {
    renderer = create(<Harness {...props} />);
  });
}

async function transition(state: AppStateStatus) {
  await act(async () => {
    changeAppState(state);
  });
}

async function settle(prompt: Prompt, outcome: 'success' | 'failure') {
  await act(async () => {
    if (outcome === 'success') prompt.resolve();
    else prompt.reject(new Error('Biometric authentication was not successful'));
  });
}

/** The most recent lock state the hook pushed to the SSH workflow layer. */
function sshWorkflowLocked(): boolean | undefined {
  const calls = jest.mocked(setSshWorkflowLocked).mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

beforeEach(() => {
  prompts.length = 0;
  jest.mocked(setSshWorkflowLocked).mockClear();
  jest.mocked(authenticateAppAccess).mockReset().mockImplementation(
    () =>
      new Promise<void>((resolve, reject) => {
        prompts.push({ resolve, reject });
      }),
  );
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, handler) => {
      changeAppState = handler;
      return { remove: jest.fn() };
    });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  jest.restoreAllMocks();
});

test('backgrounding locks the UI and SSH workflows; a denied prompt keeps both locked; a fresh success unlocks', async () => {
  await mount({ biometricOnResume: true, preferencesLoaded: true });
  // Launch and an active -> active event are not gated.
  await transition('active');
  expect(security.locked).toBe(false);
  expect(prompts).toHaveLength(0);

  await transition('background');
  expect(security.locked).toBe(true);
  expect(sshWorkflowLocked()).toBe(true);
  expect(prompts).toHaveLength(0);

  await transition('active');
  expect(prompts).toHaveLength(1);
  expect(security.locked).toBe(true);

  await settle(prompts[0], 'failure');
  expect(security.locked).toBe(true);
  expect(jest.mocked(setSshWorkflowLocked)).not.toHaveBeenCalledWith(false);

  // Positive control: an explicit retry that succeeds after the latest lock unlocks both layers.
  let retry!: Promise<void>;
  act(() => {
    retry = security.authenticateLockedApp();
  });
  expect(prompts).toHaveLength(2);
  await settle(prompts[1], 'success');
  await act(async () => {
    await retry;
  });
  expect(security.locked).toBe(false);
  expect(sshWorkflowLocked()).toBe(false);
});

// KNOWN BUG (reported, not fixed here): authenticateLockedApp has no lock generation, so a
// prompt that started before a newer background transition unlocks on its late success.
// Remove `.failing` once useApplicationSecurity.ts fences unlocks by lock generation.
test.failing('a late success from a prompt that began before a newer background lock does not clear it', async () => {
  await mount({ biometricOnResume: true, preferencesLoaded: true });

  await transition('background');
  await transition('active');
  expect(prompts).toHaveLength(1);

  // A second background transition arrives while prompt 1 is still in flight.
  await transition('background');
  expect(security.locked).toBe(true);

  await settle(prompts[0], 'success');
  expect(security.locked).toBe(true);
  expect(sshWorkflowLocked()).toBe(true);

  // Positive control: a fresh prompt for the newer lock does unlock.
  await transition('active');
  expect(prompts).toHaveLength(2);
  await settle(prompts[1], 'success');
  expect(security.locked).toBe(false);
  expect(sshWorkflowLocked()).toBe(false);
});

test('a disabled lock never locks or prompts, and enabling it takes effect on the next transition', async () => {
  await mount({ biometricOnResume: false, preferencesLoaded: true });

  await transition('background');
  await transition('active');
  expect(security.locked).toBe(false);
  expect(setSshWorkflowLocked).not.toHaveBeenCalled();
  expect(prompts).toHaveLength(0);

  await act(async () => {
    renderer!.update(<Harness biometricOnResume preferencesLoaded />);
  });
  await transition('background');
  expect(security.locked).toBe(true);
  expect(sshWorkflowLocked()).toBe(true);
});

// Deliberate product rule, reported as a fail-open window: until device preferences load,
// biometricOnResume is its default (false) and the hook cannot know the user's setting, so a
// background/resume cycle in that window neither locks nor prompts. Cold launch is never gated.
test('unloaded preferences do not lock even when the stored setting would be enabled; loading them arms the lock', async () => {
  await mount({ biometricOnResume: true, preferencesLoaded: false });

  await transition('background');
  await transition('active');
  expect(security.locked).toBe(false);
  expect(setSshWorkflowLocked).not.toHaveBeenCalled();
  expect(prompts).toHaveLength(0);

  await act(async () => {
    renderer!.update(<Harness biometricOnResume preferencesLoaded />);
  });
  await transition('background');
  await transition('active');
  expect(security.locked).toBe(true);
  expect(prompts).toHaveLength(1);
});
