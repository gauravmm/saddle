import { AppRegistry } from 'react-native';

jest.mock('../App', () => ({}));
jest.mock('../src/logBoxWarnings', () => ({}));
jest.mock('../src/i18n', () => ({}));
jest.mock('expo', () => ({ registerRootComponent: jest.fn() }));
const mockUnsubscribe = jest.fn();
let mockAttempt = 'execution-1';
let mockNotify: () => void;
jest.mock('../src/services/remoteDownloads', () => ({
  initializeRemoteDownloads: jest.fn(),
  remoteDownloads: {
    initialize: jest.fn(),
    snapshot: () => [{ id: 'job', busy: true, operation: { executionId: mockAttempt } }],
    subscribe: (callback: () => void) => {
      mockNotify = callback;
      return mockUnsubscribe;
    },
  },
}));

it('keeps Android JS running for this SFTP attempt and releases it before a retry of the same job', async () => {
  const register = jest.spyOn(AppRegistry, 'registerHeadlessTask').mockImplementation(() => {});
  try {
    require('../index');
    const provide = register.mock.calls.find(([name]) => name === 'WhipSftpDownload')![1];
    const finished = jest.fn();
    const pending = provide()({ id: 'execution-1' }).then(finished);
    await Promise.resolve();
    mockNotify();
    await Promise.resolve();
    expect(finished).not.toHaveBeenCalled();
    mockAttempt = 'execution-2';
    mockNotify();
    await pending;
    expect(finished).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    await provide()({ id: 'execution-1' });
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  } finally {
    register.mockRestore();
  }
});
