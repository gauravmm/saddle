import Slider from '@react-native-community/slider';
import type { Meta, StoryObj } from '@storybook/react-native';
import Glasses from 'lucide-react-native/icons/glasses';
import ScanLine from 'lucide-react-native/icons/scan-line';
import Smartphone from 'lucide-react-native/icons/smartphone';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { ScreenHeader, StatusBadge } from '../components/app-ui';
import { Button } from '../components/ui/button';
import { Text } from '../components/ui/text';
import { terminalColors, useTheme } from '../theme';

const maxPitch = 90;
const pitchDeadZone = 1;
const verticalPitchTravel = 22.58;
const sections = [
  {
    command: 'git status --short',
    output: [
      ' M  src/components/TerminalScreen.tsx',
      ' M  src/hooks/usePresentationSize.ts',
    ],
  },
  {
    command: 'npm test -- viewport',
    output: [
      'PASS  viewport geometry',
      'PASS  keyboard inset',
      'PASS  bottom angle behavior',
    ],
  },
  {
    command: 'npm run typecheck',
    output: ['TypeScript check passed', 'Waiting for viewer input…'],
  },
] as const;

type Layout = 'phone' | 'glasses';

export function XrPresentation({
  initialLayout = 'glasses',
  simulateTilt = false,
}: {
  initialLayout?: Layout;
  simulateTilt?: boolean;
}) {
  const { colors } = useTheme();
  const [layout, setLayout] = useState(initialLayout);
  const [pitch, setPitch] = useState(simulateTilt ? -12 : 0);
  const [bottomAngle, setBottomAngle] = useState(0);
  const [sensitivity, setSensitivity] = useState(100);
  const [viewportHeight, setViewportHeight] = useState(0);
  const effectivePitch = Math.max(0, pitch - bottomAngle - pitchDeadZone);
  const viewportOffset =
    1 - (effectivePitch * (sensitivity / 100)) / verticalPitchTravel;
  const travel = Math.max(0, Math.min(1, viewportOffset));
  const fullHeight = viewportHeight * 2;
  // The phone fits the entire source; glasses reveal one half at a time.
  const scale = layout === 'phone' ? 0.5 : 1;
  const offset = layout === 'phone' ? 0 : viewportHeight * travel;

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title="XR presentation"
        subtitle="Simulated external display"
        left={<Glasses size={26} color={colors.primary} />}
        right={<StatusBadge status="idle" label="Demo" />}
      />
      <ScrollView contentContainerClassName="gap-4 p-4">
        <View className="flex-row gap-2">
          <Button
            variant={layout === 'phone' ? 'default' : 'secondary'}
            className="flex-1"
            accessibilityState={{ selected: layout === 'phone' }}
            onPress={() => setLayout('phone')}
          >
            <Smartphone
              size={17}
              color={layout === 'phone' ? colors.onPrimary : colors.text}
            />
            <Text>Phone</Text>
          </Button>
          <Button
            variant={layout === 'glasses' ? 'default' : 'secondary'}
            className="flex-1"
            accessibilityState={{ selected: layout === 'glasses' }}
            onPress={() => setLayout('glasses')}
          >
            <Glasses
              size={19}
              color={layout === 'glasses' ? colors.onPrimary : colors.text}
            />
            <Text>Glasses</Text>
          </Button>
        </View>
        <View className="gap-2">
          <View className="flex-row justify-between">
            <Text className="text-sm font-semibold">
              {layout === 'phone'
                ? 'Fitted terminal preview'
                : 'Glasses viewport'}
            </Text>
            <Text className="text-xs text-muted-foreground">
              2× canvas height
            </Text>
          </View>
          <View
            className="overflow-hidden rounded-xl border border-border"
            style={styles.viewport}
            onLayout={event =>
              setViewportHeight(event.nativeEvent.layout.height)
            }
          >
            {viewportHeight > 0 && (
              <View
                style={[
                  styles.terminal,
                  {
                    height: fullHeight,
                    transformOrigin: 'top center',
                    transform: [{ translateY: -offset }, { scale }],
                  },
                ]}
              >
                {sections.map(section => (
                  <View key={section.command} style={styles.terminalSection}>
                    <Text style={styles.command}>❯ {section.command}</Text>
                    {section.output.map(line => (
                      <Text key={line} style={styles.terminalText}>
                        {line}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            )}
          </View>
        </View>
        <View className="gap-3 rounded-xl border border-border bg-card p-3">
          <View className="flex-row justify-between">
            <Text className="text-sm font-semibold">Head pitch</Text>
            <Text className="font-mono text-sm">{pitch}°</Text>
          </View>
          <Slider
            accessibilityLabel="Simulated head pitch"
            minimumValue={-maxPitch}
            maximumValue={maxPitch}
            step={1}
            value={pitch}
            onValueChange={setPitch}
            minimumTrackTintColor={colors.primary}
          />
          <View className="flex-row justify-between">
            <Text className="text-sm font-semibold">Bottom angle</Text>
            <Text className="font-mono text-sm">{bottomAngle}°</Text>
          </View>
          <Slider
            accessibilityLabel="Bottom angle"
            minimumValue={-maxPitch}
            maximumValue={maxPitch}
            step={1}
            value={bottomAngle}
            onValueChange={setBottomAngle}
            minimumTrackTintColor={colors.primary}
          />
          <View className="flex-row justify-between">
            <Text className="text-sm font-semibold">Pan sensitivity</Text>
            <Text className="font-mono text-sm">{sensitivity}%</Text>
          </View>
          <Slider
            accessibilityLabel="Pitch pan sensitivity"
            minimumValue={50}
            maximumValue={200}
            step={10}
            value={sensitivity}
            onValueChange={setSensitivity}
            minimumTrackTintColor={colors.primary}
          />
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              variant="secondary"
              onPress={() => setBottomAngle(pitch)}
            >
              <ScanLine size={18} color={colors.text} />
              <Text>Set bottom here</Text>
            </Button>
            {simulateTilt && (
              <Button
                onPress={() =>
                  setPitch(current => (current === -12 ? 12 : -12))
                }
              >
                <Text>{pitch === -12 ? 'Look up' : 'Look down'}</Text>
              </Button>
            )}
          </View>
          <Text
            accessibilityLiveRegion="polite"
            className="text-xs text-muted-foreground"
          >
            {layout === 'phone'
              ? 'Switch to Glasses to see pitch panning.'
              : `Bottom angle ${bottomAngle}° · ${Math.round(travel * 100)}% of vertical travel`}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { height: 242, backgroundColor: terminalColors.panel },
  terminal: {
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    backgroundColor: terminalColors.canvas,
  },
  terminalSection: {
    flex: 1,
    justifyContent: 'center',
    gap: 4,
    borderBottomWidth: 1,
    borderBottomColor: terminalColors.line,
  },
  command: {
    color: terminalColors.accent,
    fontFamily: 'monospace',
    fontSize: 13,
  },
  terminalText: {
    color: terminalColors.text,
    fontFamily: 'monospace',
    fontSize: 11,
  },
});

const meta = {
  title: 'XR/Presentation',
  component: XrPresentation,
} satisfies Meta<typeof XrPresentation>;
export default meta;
type Story = StoryObj<typeof meta>;

export const GlassesViewport: Story = {};
export const PhonePreview: Story = { args: { initialLayout: 'phone' } };
