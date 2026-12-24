import type { AppCoreProjection } from 'react-native-saddle-ssh';
import { terminalRoute } from './terminalAdmission';
import { sessionSnapshot } from '../liveHostSessions';
import type { PaneInfo } from '../types';

interface NotificationResponseLike {
  actionIdentifier: string;
  notification: {
    request: {
      identifier: string;
      content: {
        data?: Record<string, unknown>;
      };
    };
  };
}

export interface AgentNotificationTarget {
  notificationId: string;
  logicalId?: string;
  hostId: string;
  paneId: string;
  ownerHostId?: string;
  ownerPaneId?: string;
}

export const notificationNavigationErrors = {
  unavailable: 'Connect to the notification host to open this pane',
  connectionChanged: 'The notification connection changed; open this host again',
} as const;

export function parseAgentNotificationTarget(
  response: NotificationResponseLike,
  defaultActionIdentifier: string,
): AgentNotificationTarget | null {
  if (response.actionIdentifier !== defaultActionIdentifier) return null;
  const { identifier, content } = response.notification.request;
  const { hostId, paneId, ownerHostId, ownerPaneId, logicalId, alertToken } = content.data || {};
  if (typeof identifier !== 'string' || !identifier) return null;
  if (typeof hostId !== 'string' || !hostId) return null;
  if (typeof paneId !== 'string' || !paneId) return null;
  // The OS replaces alerts for one terminal in place. A later prompt must
  // still be tappable after a previous response was consumed.
  const target = {
    notificationId: typeof alertToken === 'string' && alertToken ? alertToken : identifier,
    hostId, paneId,
    ...(typeof logicalId === 'string' && logicalId ? { logicalId } : {}),
  };
  return typeof ownerHostId === 'string' && ownerHostId && typeof ownerPaneId === 'string' && ownerPaneId
    ? { ...target, ownerHostId, ownerPaneId } : target;
}

/** A tap can outlive its SSH route. Use Core's current choice for the same machine and pane. */
export function routeAgentNotification(
  { sessions }: AppCoreProjection, target: AgentNotificationTarget,
): AgentNotificationTarget {
  // An old gateway alias can be reassigned. Start from the owner saved
  // with the alert, even if its session hasn't been restored yet.
  const hostId = target.ownerHostId ?? target.hostId;
  const paneId = target.ownerPaneId ?? target.paneId;
  const source = sessions.find(s => s.hostId === hostId);
  const logicalId = target.logicalId;
  if (logicalId) {
    const selected = terminalRoute({ sessions }, logicalId, paneId);
    return { ...target, logicalId, hostId: selected?.session.hostId ?? hostId, paneId: selected?.paneId ?? paneId };
  }
  const route = source?.paneRoutes?.[paneId];
  const owner = route ? sessions.find(s => s.id === route.ownerSessionId) : source;
  if (!owner) return { ...target, hostId, paneId };
  const localId = route?.ownerPaneId ?? paneId;
  for (const session of sessions) {
    if (session.connectionStatus !== 'ready' || session.hostState?.freshness !== 'fresh') continue;
    for (const [candidateId, candidate] of Object.entries(session.paneRoutes ?? {})) {
      if (candidate.selected && candidate.ownerSessionId === owner.id && candidate.ownerPaneId === localId) {
        return { ...target, hostId: session.hostId, paneId: candidateId };
      }
    }
  }
  return { ...target, hostId: owner.hostId, paneId: localId };
}

export function resolveAgentNotificationTarget(
  state: AppCoreProjection,
  target: Pick<AgentNotificationTarget, 'hostId' | 'paneId' | 'logicalId'>,
): { sessionId: string; pane: PaneInfo } | null {
  const session = state.sessions.find(item => item.hostId === target.hostId);
  const proof = session?.terminalRoutes?.[target.paneId];
  if (proof && !target.logicalId) return null;
  if (target.logicalId && (proof?.logicalId !== target.logicalId || !proof.selected || !proof.eligible)) return null;
  const pane = session && sessionSnapshot(session).panes.find(item => item.pane_id === target.paneId);
  return session && pane ? { sessionId: session.id, pane } : null;
}

/** Resolve only synchronized state from the authenticated current runtime. */
export async function restoreAgentNotificationTarget({
  target, getState, ensureReady, refresh, checkCurrent,
}: {
  target: Pick<AgentNotificationTarget, 'hostId' | 'paneId' | 'logicalId'>;
  getState: () => AppCoreProjection;
  ensureReady: () => Promise<void>;
  refresh: (sessionId: string) => Promise<void>;
  checkCurrent: () => void;
}): Promise<{sessionId: string; pane: PaneInfo}> {
  await ensureReady();
  checkCurrent();
  let state = getState();
  const session = state.sessions.find(item => item.hostId === target.hostId);
  if (!session) throw new Error(notificationNavigationErrors.unavailable);
  const synchronized = () => {
    const current = state.sessions.find(item => item.id === session.id);
    const hostState = current?.hostState;
    return current?.connectionStatus === 'ready' && hostState?.freshness === 'fresh'
      && hostState.syncStatus === 'synced' && !hostState.needsResync && Boolean(hostState.snapshot);
  };
  if (!synchronized() || !resolveAgentNotificationTarget(state, target)) {
    await refresh(session.id);
    checkCurrent();
    state = getState();
  }
  if (!synchronized()) throw new Error('The notification host state is not synchronized');
  const resolved = resolveAgentNotificationTarget(state, target);
  if (!resolved) throw new Error('This notification pane is no longer available');
  return resolved;
}
