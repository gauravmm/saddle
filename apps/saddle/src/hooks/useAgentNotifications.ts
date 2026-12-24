import { parseAgentNotificationTarget } from '../lib/notificationNavigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';

import {
  dismissAgentAlertsForPane,
  dismissAgentNotification,
  prepareAlerts,
} from '../services/alerts';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import {
  operationalErrorDetails,
  recordOperationalDiagnostic,
} from '../services/operationalDiagnostics';

/** Owns notification setup, response delivery, and tap dismissal. */
export function useAgentNotifications() {
  const [ready, setReady] = useState<boolean>();
  const [response, setResponse] =
    useState<Notifications.NotificationResponse | null>(null);
  const handledNotificationIdRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    let latest = 0;
    const refresh = async () => {
      const check = ++latest;
      const permission = await Notifications.getPermissionsAsync();
      if (active && check === latest) setReady(permission.granted);
    };
    reportBackgroundFailure(prepareAlerts().then(refresh), 'agent-alerts-prepare');
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') reportBackgroundFailure(refresh(), 'agent-alerts-permission');
    });
    let receivedResponse = false;
    const accept = (value: Notifications.NotificationResponse) => {
      if (value.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      if (!active) return;
      const target = parseAgentNotificationTarget(value, Notifications.DEFAULT_ACTION_IDENTIFIER);
      if (target) {
        reportBackgroundFailure(
          target.logicalId
            ? dismissAgentNotification(value.notification.request.identifier, {
                logicalId: target.logicalId, token: target.notificationId,
              })
            : Promise.all([
                dismissAgentAlertsForPane(target.hostId, target.paneId),
                dismissAgentNotification(target.notificationId),
              ]),
          'agent-alert-tap-dismiss',
        );
      }
      setResponse(value);
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(
      value => {
        receivedResponse = true;
        accept(value);
      },
    );
    Notifications.getLastNotificationResponseAsync()
      .then(value => {
        if (active && !receivedResponse && value) return accept(value);
      })
      .catch(error => {
        recordOperationalDiagnostic('warn', 'Notification', 'last-notification-response-read-failed', {
          operation: 'getLastNotificationResponseAsync',
          ...operationalErrorDetails(error),
        });
      });
    return () => {
      active = false;
      foreground.remove();
      subscription.remove();
    };
  }, []);

  const wasHandled = useCallback(
    (notificationId: string) =>
      handledNotificationIdRef.current === notificationId,
    [],
  );

  const consume = useCallback((notificationId: string) => {
    handledNotificationIdRef.current = notificationId;
    Notifications.clearLastNotificationResponse();
    setResponse(null);
  }, []);

  return useMemo(
    () => ({ response, wasHandled, consume, ready }),
    [consume, response, wasHandled, ready],
  );
}
