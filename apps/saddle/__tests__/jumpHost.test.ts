import { HerdrClient } from '../src/services/HerdrClient';
import type { ConnectionProfile } from '../src/types';

jest.mock('react-native-saddle-ssh', () => (
  require('./mockSaddleSsh').createMockWhipSshModule()
));

const mockSaddleSsh = require('./mockSaddleSsh').getMockWhipSshControl();
const connectWithPassword: jest.Mock = mockSaddleSsh.connectWithPassword;
const connectWithPasswordViaJump: jest.Mock = mockSaddleSsh.connectWithPasswordViaJump;
const connectWithKey: jest.Mock = mockSaddleSsh.connectWithKey;

function profile(
  id: string,
  host: string,
  port = '22',
): ConnectionProfile {
  return {
    id,
    name: id,
    host,
    port,
    username: `${id}-user`,
    authMode: 'password',
    secret: `${id}-password`,
    passphrase: '',
    herdrCommand: 'herdr',
    sessionName: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function nativeClient() {
  return {
    closeAllHerdrBridges: jest.fn(),
    off: jest.fn(),
    disconnect: jest.fn(),
    setAgentForwarding: jest.fn(),
  };
}

describe('SSH jump hosts', () => {
  beforeEach(() => {
    connectWithPassword.mockReset();
    connectWithPasswordViaJump.mockReset();
    connectWithKey.mockReset();
  });

  it('connects a nested ProxyJump chain from the outermost host to the destination', async () => {
    const outerProfile = { ...profile('outer', 'outer.example.test'), cloudflareTunnel: true };
    const innerProfile = profile('inner', 'inner.internal', '2200');
    const targetProfile = profile('target', 'target.internal');
    const outer = nativeClient();
    const inner = nativeClient();
    const target = nativeClient();
    connectWithPassword.mockResolvedValueOnce(outer);
    connectWithPasswordViaJump
      .mockResolvedValueOnce(inner)
      .mockResolvedValueOnce(target);
    const client = new HerdrClient();

    await client.connect(targetProfile, [outerProfile, innerProfile]);

    expect(mockSaddleSsh.createHostRuntime).toHaveBeenLastCalledWith(expect.objectContaining({
      ssh: expect.objectContaining({ cloudflareTunnel: false }),
      jumpHosts: [
        expect.objectContaining({ cloudflareTunnel: true, port: 22 }),
        expect.objectContaining({ cloudflareTunnel: false }),
      ],
    }), expect.any(Function));
    expect(connectWithPassword).toHaveBeenNthCalledWith(
      1,
      'outer.example.test',
      22,
      'outer-user',
      'outer-password',
    );
    expect(connectWithPasswordViaJump).toHaveBeenNthCalledWith(
      1,
      'inner.internal',
      2200,
      'inner-user',
      'inner-password',
      outer,
    );
    expect(connectWithPasswordViaJump).toHaveBeenNthCalledWith(
      2,
      'target.internal',
      22,
      'target-user',
      'target-password',
      inner,
    );

    await client.disconnect();

    expect(target.disconnect).toHaveBeenCalledTimes(1);
    expect(inner.disconnect).toHaveBeenCalledTimes(1);
    expect(outer.disconnect).toHaveBeenCalledTimes(1);
    expect(jest.mocked(inner.disconnect).mock.invocationCallOrder[0])
      .toBeLessThan(jest.mocked(outer.disconnect).mock.invocationCallOrder[0]);
  });

  it('retires a cached direct jump when switching it to Cloudflare Tunnel', async () => {
    const jump = profile('jump', 'jump.example.test');
    const target = profile('target', 'target.internal');
    const direct = nativeClient();
    connectWithPassword.mockResolvedValueOnce(direct).mockResolvedValueOnce(nativeClient());
    connectWithPasswordViaJump.mockResolvedValueOnce(nativeClient()).mockResolvedValueOnce(nativeClient());
    const client = new HerdrClient();
    await client.connect(target, [jump]);
    mockSaddleSsh.getHostRuntime.mockReturnValueOnce(client.activeNative);
    await client.connect(target, [{ ...jump, cloudflareTunnel: true }]);
    expect(direct.disconnect).toHaveBeenCalledTimes(1);
    expect(connectWithPassword).toHaveBeenCalledTimes(2);
    await client.disconnect();
  });

  it('closes connected proxies when a later hop fails', async () => {
    const outer = nativeClient();
    connectWithPassword.mockResolvedValueOnce(outer);
    connectWithPasswordViaJump.mockRejectedValueOnce(new Error('jump authentication failed'));
    const client = new HerdrClient();

    await expect(client.connect(
      profile('target', 'target.internal'),
      [profile('outer', 'outer.example.test'), profile('inner', 'inner.internal')],
    )).rejects.toThrow('jump authentication failed');

    expect(outer.disconnect).toHaveBeenCalledTimes(1);
  });

  it('enables agent forwarding on an opted-in private-key host', async () => {
    const target = nativeClient();
    connectWithKey.mockResolvedValueOnce(target);
    const targetProfile: ConnectionProfile = {
      ...profile('target', 'target.example.test'),
      authMode: 'key',
      secret: 'private-key',
      forwardAgent: true,
    };
    const client = new HerdrClient();

    await client.connect(targetProfile);

    expect(connectWithKey).toHaveBeenCalledWith(
      'target.example.test',
      22,
      'target-user',
      'private-key',
      undefined,
    );
    expect(target.setAgentForwarding).toHaveBeenCalledWith(true);
  });

});
