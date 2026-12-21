import { useCallback, useEffect, useRef, useState } from 'react';

import {
  chatAgentForPane,
  chatAgentDisplayName,
  type ChatAgent,
} from '../lib/agentChatSession';
import type { HerdrClient } from '../services/HerdrClient';
import {
  agentTranscriptService,
  type AgentChatProjection,
} from '../services/NativeTranscriptService';
import { recordAgentChatDiagnostic } from '../services/agentChatDiagnostics';
import type { PaneInfo } from '../types';

export type ChatOpenNotice =
  | { type: 'identity'; agent: ChatAgent; title: string; message: string }
  | { type: 'error'; title: string; message: string };

type BoundChat = Extract<AgentChatProjection, { type: 'bound' }>;
interface Options {
  hostSessionId: string;
  terminalId: string | null;
  pane: PaneInfo | undefined;
  visible: boolean;
  client: Pick<HerdrClient, 'native' | 'snapshot'> | null;
  onBound: (projection: BoundChat) => void;
  onRefresh: () => Promise<void>;
}

/** Owns explicit opening/setup only; a bound request hands loading to presentation. */
export function useAgentChatOpen(options: Options) {
  const { hostSessionId, terminalId, pane, visible, client } = options;
  const latest = useRef(options);
  latest.current = options;
  const generation = useRef(0);
  const [operation, setOperation] = useState<{
    terminalId: string;
    phase: 'opening';
  } | null>(null);
  const [notice, setNotice] = useState<ChatOpenNotice | null>(null);
  const cancel = useCallback(() => {
    generation.current += 1;
    setOperation(null);
    setNotice(null);
  }, []);

  useEffect(() => {
    cancel();
    return () => {
      generation.current += 1;
    };
  }, [hostSessionId, terminalId, pane?.pane_id, visible, client, cancel]);

  const run = async () => {
    if (!client || !terminalId || !visible)
      return;
    const request = ++generation.current;
    const isCurrent = () =>
      generation.current === request &&
      latest.current.hostSessionId === hostSessionId &&
      latest.current.terminalId === terminalId &&
      latest.current.pane?.pane_id === pane?.pane_id &&
      latest.current.client === client &&
      latest.current.visible;
    const diagnose = (event: string, reason?: string) =>
      recordAgentChatDiagnostic(`chat-open-${event}`, { request, reason });
    setNotice(null);
    setOperation({ terminalId, phase: 'opening' });
    diagnose('requested');
    try {
      let projection = agentTranscriptService.activate(
        hostSessionId,
        terminalId,
        client.native,
      );
      let chatPane = pane;
      if (projection.type === 'no-chat') {
        diagnose('native-no-chat', projection.reason);
        diagnose('refreshing');
        const refreshed = await client.snapshot();
        if (!isCurrent()) return;
        chatPane = refreshed.panes.find(
          item => item.terminal_id === terminalId,
        );
        projection = agentTranscriptService.activate(
          hostSessionId,
          terminalId,
          client.native,
        );
      }
      if (!isCurrent()) return;
      if (projection.type === 'bound') {
        diagnose('bound');
        latest.current.onBound(projection);
        return;
      }
      diagnose('native-no-chat', projection.reason);
      switch (projection.reason) {
        case 'host-state-unavailable':
          throw new Error(
            'The host state is unavailable. Reconnect to the host and try Chat again.',
          );
        case 'terminal-not-found':
          throw new Error(
            'This terminal is no longer available on the host. Select an active terminal and try Chat again.',
          );
        case 'unsupported-pane':
          break;
      }
      // Rust's recognition selects setup; native binding admission stays authoritative.
      const agent = chatAgentForPane(chatPane);
      if (!agent || !chatPane) {
        throw new Error(
          'This terminal no longer has a supported Chat agent. Start a supported agent and try Chat again.',
        );
      }
      const name = chatAgentDisplayName(agent);
      setNotice({
        type: 'identity',
        agent,
        title: `${name} Chat identity unavailable`,
        message: `The host could not bind Chat to this ${name} process. If the session has not started yet, wait a moment or restart ${name} in this pane, then try Chat again.`,
      });
      diagnose('remediation', 'identity-unavailable');
    } catch (error) {
      if (isCurrent()) {
        const message = error instanceof Error ? error.message : String(error);
        diagnose('failed', message);
        setNotice({
          type: 'error',
          title: 'Could not open Chat',
          message,
        });
      }
    } finally {
      if (isCurrent()) {
        setOperation(null);
      } else diagnose('cancelled');
    }
  };

  return {
    pendingTerminalId: operation?.terminalId ?? null,
    notice,
    dismissNotice: () => setNotice(null),
    cancel,
    open: () => run(),
  };
}
