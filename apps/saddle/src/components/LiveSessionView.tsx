import { useCallback } from 'react';
import type { SpacesSidebar } from '../hooks/useSpacesSidebar';
import type { ComposerDraftRequest } from '../lib/composerDraftRequest';
import type { TerminalComposerStore } from '../lib/terminalComposerStore';

import type {
  TerminalControlId,
  TerminalControlUsage,
} from '../lib/terminalControls';
import type { TerminalRenderTarget, TerminalReopen } from '../lib/terminalRenderer';
import type { SessionPresentation } from '../liveHostSessions';
import type { TerminalPreferences } from '../services/devicePreferences';
import type { HerdrClient } from '../services/HerdrClient';
import type {
  TerminalSessionsState,
  TerminalSessionStatus,
} from '../terminalSessions';
import type { PaneInfo } from '../types';
import { SessionScreen } from './SessionScreen';

interface Props {
  sidebar?: SpacesSidebar;
  composerDraftRequest?: ComposerDraftRequest;
  onComposerDraftConsumed?: (id: number) => void;
  session: SessionPresentation;
  reopen?: TerminalReopen;
  client: HerdrClient | null;
  visible: boolean;
  retainCanvas?: boolean;
  attentionVisible?: boolean;
  latencyMs: number | null;
  latencyWarningActive: boolean;
  terminalState: TerminalSessionsState;
  terminalTargets: readonly TerminalRenderTarget[];
  terminalPreferences: TerminalPreferences;
  terminalControlUsage: TerminalControlUsage;
  terminalHistory: readonly string[];
  onOpenFiles: (
    sessionId: string,
    terminalId: string,
  ) => void;
  composerStore: TerminalComposerStore;
  onTerminalControlUse: (control: TerminalControlId) => void;
  onTerminalHistoryEntry: (entry: string) => void;
  onInteraction: (sessionId: string, tabId: string) => void;
  onExit: () => void;
  onOpenPane: (sessionId: string, pane: PaneInfo) => void;
  onActivateTerminal: (sessionId: string, pane: PaneInfo) => void;
  onOpenSshShell: (sessionId: string, title?: string) => void;
  onSelectSshShell: (sessionId: string, terminalId: string) => void;
  onRenameSshShell: (sessionId: string, terminalId: string, title: string) => void;
  onCloseTerminal: (sessionId: string, terminalId: string) => void;
  onTerminalStatus: (
    sessionId: string,
    terminalId: string,
    status: TerminalSessionStatus,
    error?: string,
    reconnectAttempt?: number,
  ) => void;
  onXrFontSizeChange?: (size: number) => void;
  onTerminalFontSizeChange: (
    sessionId: string,
    terminalId: string,
    fontSize: number,
  ) => void;
}

/** Adapts one application-level live host into SessionScreen's local contract. */
export function LiveSessionView({
  sidebar,
  composerDraftRequest,
  onComposerDraftConsumed,
  session,
  reopen,
  client,
  visible,
  retainCanvas,
  attentionVisible,
  latencyMs,
  latencyWarningActive,
  terminalState,
  terminalTargets,
  terminalPreferences,
  terminalControlUsage,
  terminalHistory,
  onOpenFiles,
  composerStore,
  onTerminalControlUse,
  onTerminalHistoryEntry,
  onInteraction,
  onExit,
  onOpenPane,
  onActivateTerminal,
  onOpenSshShell,
  onSelectSshShell,
  onRenameSshShell,
  onCloseTerminal,
  onTerminalStatus,
  onXrFontSizeChange,
  onTerminalFontSizeChange,
}: Props) {
  const sessionId = session.id;
  const openPane = useCallback(
    (pane: PaneInfo) => onOpenPane(sessionId, pane),
    [onOpenPane, sessionId],
  );
  const activateTerminal = useCallback(
    (pane: PaneInfo) => onActivateTerminal(sessionId, pane),
    [onActivateTerminal, sessionId],
  );
  const closeTerminal = useCallback(
    (terminalId: string) => onCloseTerminal(sessionId, terminalId),
    [onCloseTerminal, sessionId],
  );
  const openSshShell = useCallback(
    (title?: string) => onOpenSshShell(sessionId, title),
    [onOpenSshShell, sessionId],
  );
  const selectSshShell = useCallback(
    (terminalId: string) => onSelectSshShell(sessionId, terminalId),
    [onSelectSshShell, sessionId],
  );
  const renameSshShell = useCallback(
    (terminalId: string, title: string) => onRenameSshShell(sessionId, terminalId, title),
    [onRenameSshShell, sessionId],
  );
  const openFiles = useCallback(
    (terminalId: string) =>
      onOpenFiles(sessionId, terminalId),
    [onOpenFiles, sessionId],
  );
  return (
    <SessionScreen
      sidebar={sidebar}
      composerDraftRequest={composerDraftRequest}
      onComposerDraftConsumed={onComposerDraftConsumed}
      hostId={session.hostId}
      hostSessionId={sessionId}
      hostReady={session.connectionStatus === 'ready'}
      paneRoutes={session.paneRoutes}
      reopen={reopen}
      visible={visible}
      retainCanvas={retainCanvas}
      attentionVisible={attentionVisible}
      snapshot={session.snapshot}
      client={client}
      terminalState={terminalState}
      terminalTargets={terminalTargets}
      latencyMs={latencyMs}
      latencyWarningActive={latencyWarningActive}
      onOpenPane={openPane}
      onActivateTerminal={activateTerminal}
      onOpenSshShell={openSshShell}
      onSelectSshShell={selectSshShell}
      onRenameSshShell={renameSshShell}
      onCloseTerminal={closeTerminal}
      onTerminalStatus={onTerminalStatus}
      onXrFontSizeChange={onXrFontSizeChange}
      onTerminalFontSizeChange={onTerminalFontSizeChange}
      terminalPreferences={terminalPreferences}
      terminalControlUsage={terminalControlUsage}
      terminalHistory={terminalHistory}
      onOpenFiles={openFiles}
      composerStore={composerStore}
      onTerminalControlUse={onTerminalControlUse}
      onTerminalHistoryEntry={onTerminalHistoryEntry}
      onInteraction={tabId => onInteraction(sessionId, tabId)}
      onExit={onExit}
    />
  );
}
