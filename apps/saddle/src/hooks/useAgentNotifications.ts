import { parseAgentNotificationTarget } from '../lib/notificationNavigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  const [ready, setReady] = useState(false);
  const [response, setResponse] =
    useState<Notifications.NotificationResponse | null>(null);
  const handledNotificationIdRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    reportBackgroundFailure(prepareAlerts().then(async () => {
      if (active) setReady((await Notifications.getPermissionsAsync()).granted);
    }), 'agent-alerts-prepare');
    let receivedResponse = false;
    const accept = (value: Notifications.NotificationResponse) => {
      if (value.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      if (!active) return;
      const target = parseAgentNotificationTarget(value, Notifications.DEFAULT_ACTION_IDENTIFIER);
      if (target) {
        reportBackgroundFailure(
          Promise.all([
            dismissAgentAlertsForPane(target.hostId, target.paneId),
            dismissAgentNotification(target.notificationId),
          ]).then(() => undefined),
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
