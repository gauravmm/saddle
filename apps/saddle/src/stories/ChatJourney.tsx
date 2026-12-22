import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import {
  AgentChatPartKind,
  AgentChatRowContent,
  AgentChatRowPatch,
  AgentChatRowSpacing,
  type AgentChatRow,
} from 'react-native-saddle-ssh/src/generated-entry';

import type {
  AgentChatState,
  TranscriptMessage,
  TranscriptTurn,
} from '../agentChat';
import { AgentChatView } from '../components/AgentChatView';
import { ScreenHeader, StatusBadge } from '../components/app-ui';
import { FixtureComposer } from './FixtureComposer';

const sessionId = 'fixture-viewport-chat';
const user: TranscriptMessage = {
  id: 'request',
  role: 'user',
  parts: [
    {
      type: 'text',
      id: 'request-text',
      text: 'Check the viewport tests before I try the build on the glasses.',
    },
  ],
  diffs: [],
};
const assistant: TranscriptMessage = {
  id: 'response',
  parentId: user.id,
  role: 'assistant',
  parts: [
    {
      type: 'tool',
      id: 'tool-test',
      callId: 'tool-test',
      tool: 'exec_command',
      state: {
        status: 'completed',
        input: { cmd: 'npm test -- viewport' },
        output:
          'PASS  viewport geometry\nPASS  keyboard inset\nPASS  bottom angle',
        files: [],
        diagnostics: [],
        loaded: [],
      },
    },
    {
      type: 'text',
      id: 'response-text',
      text: 'The viewport checks passed. The phone preview stays visible above the keyboard, and **Set bottom here** saves the angle where the prompt stays visible.',
    },
  ],
  diffs: [],
};
const initialTurns: TranscriptTurn[] = [
  { id: 'viewport', user, assistants: [assistant], status: 'idle', diffs: [] },
];

function rowsForTurns(turns: readonly TranscriptTurn[]): AgentChatRow[] {
  return turns.flatMap(turn => {
    const rows: AgentChatRow[] = [];
    if (turn.user) {
      rows.push({
        id: turn.user.id,
        turnId: turn.id,
        spacing: AgentChatRowSpacing.Turn,
        content: new AgentChatRowContent.User({ messageId: turn.user.id }),
      });
    }
    for (const reply of turn.assistants) {
      reply.parts.forEach((part, partIndex) => {
        rows.push({
          id: part.id,
          turnId: turn.id,
          spacing: AgentChatRowSpacing.Part,
          content: new AgentChatRowContent.Part({
            messageId: reply.id,
            partId: part.id,
            partIndex,
            kind:
              part.type === 'tool'
                ? AgentChatPartKind.Tool
                : AgentChatPartKind.Text,
            first: partIndex === 0,
            streaming: false,
          }),
        });
      });
    }
    return rows;
  });
}

export function AgentConversation() {
  const [turns, setTurns] = useState(initialTurns);
  const [height, setHeight] = useState(0);
  const [nudged, setNudged] = useState(false);
  // The chat can keep a scroll extent from before its last layout until the next
  // scroll, which leaves the scroll thumb slightly off. A short change of its
  // height makes it scroll to the end again and report the final extent.
  useEffect(() => {
    const nudge = setTimeout(() => setNudged(true), 400);
    const release = setTimeout(() => setNudged(false), 600);
    return () => {
      clearTimeout(nudge);
      clearTimeout(release);
    };
  }, [turns, height]);
  const revision = turns.length;
  const rows = useRef(rowsForTurns(turns));
  rows.current = rowsForTurns(turns);
  const fixtureRuntime = useMemo<
    NonNullable<ComponentProps<typeof AgentChatView>['searchRuntime']>
  >(
    () => ({
      // Search is disabled in this fixture. Only row polling is available.
      agentTranscriptSearch: () => {
        throw new Error('Search is unavailable in the demo.');
      },
      agentChatRows: () => ({
        dispose: () => undefined,
        poll: (after, transcriptRevision) =>
          Promise.resolve({
            baseRevision: after,
            revision: transcriptRevision,
            transcriptRevision,
            patches:
              after === transcriptRevision
                ? []
                : [new AgentChatRowPatch.Reset({ rows: rows.current })],
          }),
      }),
    }),
    [],
  );
  const state: AgentChatState = {
    sessionId,
    revision,
    status: 'live',
    transcript: {
      sessionId,
      turns,
      messages: turns.flatMap(turn => [
        ...(turn.user ? [turn.user] : []),
        ...turn.assistants,
      ]),
    },
  };
  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title="Viewport checks"
        subtitle="Orchard · Demo conversation"
        right={<StatusBadge status="done" label="Ready" />}
      />
      <View
        className="flex-1"
        style={{ paddingBottom: nudged ? 8 : 0 }}
        onLayout={event => setHeight(event.nativeEvent.layout.height)}
      >
        <AgentChatView
          agent="codex"
          agentStatus="idle"
          state={state}
          searchKey={sessionId}
          searchRuntime={fixtureRuntime}
          contentInsets={{ top: 0, bottom: 0 }}
          latestButtonBottom={12}
          onOpenFile={() => undefined}
          onOpenWebLink={() => undefined}
        />
      </View>
      <FixtureComposer
        onSend={text =>
          setTurns(current => {
            const id = `demo-${current.length}`;
            return [
              ...current,
              {
                id,
                status: 'idle',
                diffs: [],
                user: {
                  id: `${id}-user`,
                  role: 'user',
                  parts: [{ type: 'text', id: `${id}-prompt`, text }],
                  diffs: [],
                },
                assistants: [
                  {
                    id: `${id}-assistant`,
                    role: 'assistant',
                    diffs: [],
                    parts: [
                      {
                        type: 'text',
                        id: `${id}-reply`,
                        text: text.includes('Attached: viewport-notes.md')
                          ? 'Three viewport checks passed. The notes confirm that the bottom angle stays saved after reconnecting the glasses.'
                          : 'Attach viewport-notes.md and I can compare the notes with the test results.',
                      },
                    ],
                  },
                ],
              },
            ];
          })
        }
      />
    </View>
  );
}
