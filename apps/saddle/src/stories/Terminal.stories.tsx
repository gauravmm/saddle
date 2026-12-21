import type { Meta, StoryObj } from '@storybook/react-native';
import TerminalIcon from 'lucide-react-native/icons/square-terminal';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { AnsiOutput } from '../components/AnsiOutput';
import { ScreenHeader, StatusBadge } from '../components/app-ui';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Text } from '../components/ui/text';
import { TERMINAL_TEXT_CONTROL_CLASS } from '../lib/terminalControls';
import {
  applyTerminalModifiers,
  type TerminalModifierState,
} from '../lib/terminalInput';
import { terminalColors } from '../theme';

const prompt =
  '\u001b[38;5;114morchard\u001b[0m \u001b[38;5;111m~/whip\u001b[0m $';
const initialOutput = [
  `${prompt} git status --short`,
  ' M src/components/TerminalScreen.tsx',
  `${prompt} npm run typecheck`,
  '\u001b[38;5;114m✓ TypeScript check passed\u001b[0m',
].join('\n');
const fixtureResponses: Record<string, string | undefined> = {
  'git status --short': ' M src/components/TerminalScreen.tsx',
  pwd: '/home/dev/whip',
  ls: 'README.md  android  ios  src',
  help: 'Try pwd, ls, git status --short, or clear.',
  '': '',
};
const keys = [
  { label: 'ESC', accessibilityLabel: 'Escape', value: '\u001b' },
  { label: 'TAB', accessibilityLabel: 'Tab', value: '\t' },
  { label: '↑', accessibilityLabel: 'Up arrow', value: '\u001b[A' },
  { label: '←', accessibilityLabel: 'Left arrow', value: '\u001b[D' },
  { label: '→', accessibilityLabel: 'Right arrow', value: '\u001b[C' },
  { label: '↓', accessibilityLabel: 'Down arrow', value: '\u001b[B' },
  { label: '/', accessibilityLabel: 'Slash', value: '/' },
  { label: 'ENTER', accessibilityLabel: 'Enter', value: '\r' },
] as const;
const modifiers = ['Ctrl', 'Alt', 'Shift'] as const;
type Modifier = (typeof modifiers)[number];
const modifiersOff: Record<Modifier, TerminalModifierState> = {
  Ctrl: 'off',
  Alt: 'off',
  Shift: 'off',
};

export function Terminal({ showKeyBytes = false }: { showKeyBytes?: boolean }) {
  const [output, setOutput] = useState(initialOutput);
  const [command, setCommand] = useState('');
  const [activeModifiers, setModifiers] = useState(modifiersOff);
  const [inputBytes, setInputBytes] = useState('');
  const runCommand = () => {
    const input = command.trim();
    setCommand('');
    if (input === 'clear') setOutput('');
    else {
      const response = Object.hasOwn(fixtureResponses, input)
        ? fixtureResponses[input]
        : 'No demo response for this command. Try help.';
      setOutput(current =>
        [current, `${prompt} ${input}`, response].filter(Boolean).join('\n'),
      );
    }
  };
  const pressKey = (value: string) => {
    const encoded = applyTerminalModifiers(
      value,
      activeModifiers.Ctrl,
      activeModifiers.Alt,
      activeModifiers.Shift,
    );
    setInputBytes(
      Array.from(encoded, character =>
        character.codePointAt(0)!.toString(16).padStart(2, '0'),
      ).join(' '),
    );
    setModifiers({
      Ctrl: activeModifiers.Ctrl === 'locked' ? 'locked' : 'off',
      Alt: activeModifiers.Alt === 'locked' ? 'locked' : 'off',
      Shift: activeModifiers.Shift === 'locked' ? 'locked' : 'off',
    });
    if (encoded === '\r') runCommand();
    if (encoded === '\u001b') setCommand('');
    if (encoded === '\u001b[A') {
      const lastCommand = output
        .split('\n')
        .reverse()
        .find(line => line.startsWith(`${prompt} `));
      if (lastCommand) setCommand(lastCommand.slice(prompt.length + 1));
    }
    if (encoded.length === 1 && encoded >= ' ')
      setCommand(current => current + encoded);
  };

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title={showKeyBytes ? 'Keyboard toolbar' : 'Shell'}
        subtitle="Orchard · Offline sandbox"
        left={<TerminalIcon size={24} color={terminalColors.accent} />}
        right={<StatusBadge status="idle" label="Demo" />}
      />
      <AnsiOutput value={[output, prompt].filter(Boolean).join('\n')} />
      <View className="gap-2 p-3">
        {showKeyBytes && (
          <Text
            accessibilityLiveRegion="polite"
            className="font-mono text-xs text-muted-foreground"
          >
            {inputBytes
              ? `Hex bytes  ${inputBytes}`
              : 'Press a key to inspect its encoded bytes.'}
          </Text>
        )}
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2"
        >
          {modifiers.map(modifier => (
            <Button
              key={modifier}
              accessibilityLabel={modifier}
              accessibilityHint="Tap to arm for one key. Hold to lock."
              accessibilityState={{
                selected: activeModifiers[modifier] !== 'off',
              }}
              className={TERMINAL_TEXT_CONTROL_CLASS}
              variant={
                activeModifiers[modifier] === 'off' ? 'secondary' : 'default'
              }
              onPress={() =>
                setModifiers(current => ({
                  ...current,
                  [modifier]: current[modifier] === 'off' ? 'armed' : 'off',
                }))
              }
              onLongPress={() =>
                setModifiers(current => ({ ...current, [modifier]: 'locked' }))
              }
            >
              <Text>
                {modifier}
                {activeModifiers[modifier] === 'locked' ? ' ·' : ''}
              </Text>
            </Button>
          ))}
          {keys.map(key => (
            <Button
              key={key.label}
              className={TERMINAL_TEXT_CONTROL_CLASS}
              variant="secondary"
              accessibilityLabel={key.accessibilityLabel}
              onPress={() => pressKey(key.value)}
            >
              <Text>{key.label}</Text>
            </Button>
          ))}
        </ScrollView>
        <View className="flex-row items-center gap-2">
          <Input
            accessibilityLabel="Demo command"
            placeholder="Try pwd or help"
            className="flex-1 font-mono"
            autoCapitalize="none"
            autoCorrect={false}
            value={command}
            onChangeText={setCommand}
            returnKeyType="go"
            onSubmitEditing={runCommand}
          />
          <Button onPress={runCommand}>
            <Text>Run</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}

const meta = { title: 'Phone/Terminal', component: Terminal } satisfies Meta<
  typeof Terminal
>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Shell: Story = {};
export const KeyboardToolbar: Story = { args: { showKeyBytes: true } };
