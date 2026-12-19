import { useState } from 'react';
import { Keyboard, View } from 'react-native';

import { MessageComposer } from '../components/MessageComposer';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Text } from '../components/ui/text';
import { useTheme } from '../theme';

const voiceSample = 'Summarize the viewport behavior for the release notes.';

export function FixtureComposer({
  initialDraft = '',
  onSend,
}: {
  initialDraft?: string;
  onSend: (text: string) => void;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState(initialDraft);
  const [attached, setAttached] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [inputVersion, setInputVersion] = useState(0);
  const send = () => {
    if (!draft.trim() && !attached) return false;
    onSend(
      [draft.trim(), attached ? 'Attached: viewport-notes.md' : '']
        .filter(Boolean)
        .join('\n\n'),
    );
    setDraft('');
    setAttached(false);
    setExpanded(false);
    setInputVersion(current => current + 1);
    Keyboard.dismiss();
    return true;
  };

  if (expanded) {
    return (
      <View className="gap-2 border-t border-border bg-background p-3">
        <Input
          accessibilityLabel="Expanded draft"
          multiline
          className="min-h-28 py-3"
          autoFocus
          placeholder="Write a message"
          value={draft}
          onChangeText={setDraft}
        />
        <View className="flex-row justify-end gap-2">
          <Button variant="secondary" onPress={() => setExpanded(false)}>
            <Text>Done editing</Text>
          </Button>
          <Button disabled={!draft.trim() && !attached} onPress={send}>
            <Text>Send</Text>
          </Button>
        </View>
      </View>
    );
  }

  return (
    <View className="bg-background p-3">
      <MessageComposer
        key={inputVersion}
        initialValue={draft}
        onChangeText={setDraft}
        accessibilityLabel="Draft message"
        placeholder="Write a message"
        multiline
        beforeInput={
          attached ? (
            <Button
              variant="secondary"
              size="sm"
              className="m-2 self-start"
              accessibilityLabel="Remove viewport notes attachment"
              onPress={() => setAttached(false)}
            >
              <Text>viewport-notes.md ×</Text>
            </Button>
          ) : null
        }
        actions={{
          actionColor: colors.text,
          attachLabel: 'Attach sample file',
          voiceLabel: 'Insert a sample dictated message',
          voicePhase: 'idle',
          expandLabel: 'Expand composer',
          sendLabel: 'Send demo message',
          sendColor: colors.onPrimary,
          onAttach: () => setAttached(true),
          onExpand: () => setExpanded(true),
          onVoiceInput: () => {
            setDraft(current =>
              [current, voiceSample].filter(Boolean).join(' '),
            );
            setInputVersion(current => current + 1);
          },
          onSend: send,
        }}
      />
    </View>
  );
}
