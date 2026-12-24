import { AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as Notifications from 'expo-notifications';
import { useAgentNotifications } from '../src/hooks/useAgentNotifications';
import { dismissAgentAlertsForPane, dismissAgentNotification } from '../src/services/alerts';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native', () => ({ AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) } }));
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'open',
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  clearLastNotificationResponse: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
}));
jest.mock('../src/services/alerts', () => ({
  prepareAlerts: jest.fn(async () => {}),
  dismissAgentAlertsForPane: jest.fn(async () => {}),
  dismissAgentNotification: jest.fn(async () => {}),
}));

test('swiping a Done alert never navigates to its terminal or consumes the visible turn', async () => {
  let controller!: ReturnType<typeof useAgentNotifications>;
  function Harness() {
    controller = useAgentNotifications();
    return null;
  }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<Harness />); });
  const receive = jest.mocked(Notifications.addNotificationResponseReceivedListener).mock.calls[0][0];
  const notification: Notifications.Notification = {
    date: Date.now(),
    request: {
      identifier: 'done-1', trigger: null,
      content: {
        title: 'Done', subtitle: null, body: null, categoryIdentifier: null, sound: null,
        launchImageName: null, badge: null, attachments: [], threadIdentifier: null,
        data: { status: 'done', hostId: 'host', paneId: 'pane' },
      },
    },
  };
  try {
    expect(controller.ready).toBe(true);
    const foreground = jest.mocked(AppState.addEventListener).mock.calls[0][1];
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({ granted: false } as Notifications.NotificationPermissionsStatus);
    await act(async () => { foreground('active'); });
    expect(controller.ready).toBe(false);
    await act(async () => { foreground('active'); });
    expect(controller.ready).toBe(true);
    act(() => receive({ actionIdentifier: 'dismiss', notification }));
    expect(controller.response).toBeNull();
    expect(controller.wasHandled('done-1')).toBe(false);
    expect(dismissAgentAlertsForPane).not.toHaveBeenCalled();
    expect(dismissAgentNotification).not.toHaveBeenCalled();
    const tap = { actionIdentifier: Notifications.DEFAULT_ACTION_IDENTIFIER, notification };
    await act(async () => receive(tap));
    expect(controller.response).toBe(tap);
    expect(dismissAgentAlertsForPane).toHaveBeenCalledWith('host', 'pane');
    expect(dismissAgentNotification).toHaveBeenCalledWith('done-1');
    act(() => controller.consume('done-1'));
    expect(controller.response).toBeNull();
    expect(controller.wasHandled('done-1')).toBe(true);
    expect(Notifications.clearLastNotificationResponse).toHaveBeenCalled();
    const request = notification.request;
    const next = {
      ...notification,
      request: {
        ...request, content: {
          ...request.content, data: { ...request.content.data, logicalId: 'core:one', alertToken: 'new-prompt' },
        },
      },
    };
    await act(async () => receive({ ...tap, notification: next }));
    expect(controller.wasHandled('new-prompt')).toBe(false);
    expect(dismissAgentNotification).toHaveBeenLastCalledWith('done-1', { logicalId: 'core:one', token: 'new-prompt' });
    expect(dismissAgentAlertsForPane).toHaveBeenCalledTimes(1);
  } finally {
    act(() => renderer.unmount());
  }
});
