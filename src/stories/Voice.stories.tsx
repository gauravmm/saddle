import type { Meta, StoryObj } from '@storybook/react-native';
import Mic from 'lucide-react-native/icons/mic';
import MicOff from 'lucide-react-native/icons/mic-off';
import Phone from 'lucide-react-native/icons/phone';
import PhoneOff from 'lucide-react-native/icons/phone-off';
import Volume2 from 'lucide-react-native/icons/volume-2';
import { useEffect, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';

import { Button } from '../components/ui/button';
import { Text } from '../components/ui/text';
import { VoiceOrb } from '../components/VoiceOrb';
import { VoiceTranscript } from '../components/VoiceTranscript';
import type { VoiceConversationView } from '../services/voiceConversation';

const request = 'How do I set the bottom of the glasses viewport?';
const response =
  'Look where you want to see the bottom of the canvas, then tap Set bottom here. Tilt up from that angle to pan toward the top.';
const words = response.split(' ');
const sampleWordDuration = 240;

function VoiceControls({ startSpeaking = false }: { startSpeaking?: boolean }) {
  const [phase, setPhase] = useState<'listening' | 'speaking' | 'ended'>(
    startSpeaking ? 'speaking' : 'listening',
  );
  const [startedAt, setStartedAt] = useState(Date.now);
  const [muted, setMuted] = useState(false);
  const [spokenWords, setSpokenWords] = useState(0);
  const { height } = useWindowDimensions();
  useEffect(() => {
    if (phase !== 'speaking') return;
    if (spokenWords === words.length) {
      setPhase('listening');
      return;
    }
    const timer = setTimeout(
      () => setSpokenWords(current => current + 1),
      sampleWordDuration,
    );
    return () => clearTimeout(timer);
  }, [phase, spokenWords]);

  const view: VoiceConversationView = {
    phase: phase === 'ended' ? 'listening' : phase,
    muted: muted || phase === 'ended',
    speaker: false,
    smartTurn: false,
    text: response,
    level: 0.22,
    playbackLevel: 0.55,
    progress: 0,
    error: null,
    transcript: null,
  };
  const messages = [
    {
      id: 'request',
      role: 'user' as const,
      text: request,
      spokenUtf16: request.length,
      active: false,
    },
    {
      id: 'reply',
      role: 'assistant' as const,
      text: response,
      spokenUtf16:
        phase === 'speaking'
          ? words.slice(0, spokenWords).join(' ').length
          : response.length,
      active: phase === 'speaking',
    },
  ];

  return (
    <View className="flex-1 bg-[#09090B]">
      <View className="gap-0.5 border-b border-[#34323B] px-4 py-3">
        <Text className="text-base font-semibold text-[#F5F1FF]">
          Voice controls
        </Text>
        <Text
          accessibilityLiveRegion="polite"
          className="text-xs text-[#B5AFC0]"
        >
          {phase === 'ended'
            ? 'Demo ended'
            : muted && phase === 'listening'
              ? 'Muted · simulated call'
              : phase === 'speaking'
                ? 'Sample response · simulated call'
                : 'Listening · simulated call'}
        </Text>
      </View>
      <View className="items-center px-4 py-3">
        <VoiceOrb
          view={view}
          size={Math.min(144, height * 0.22)}
          startedAt={startedAt}
        />
      </View>
      <VoiceTranscript messages={messages} reducedMotion />
      <View className="flex-row justify-center gap-3 border-t border-[#34323B] px-4 py-3">
        {phase === 'ended' ? (
          <Button
            onPress={() => {
              setStartedAt(Date.now());
              setMuted(false);
              setPhase('listening');
            }}
          >
            <Phone size={18} color="#1A1B26" />
            <Text>Restart demo</Text>
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              size="icon"
              accessibilityLabel={muted ? 'Unmute demo' : 'Mute demo'}
              accessibilityState={{ selected: muted }}
              onPress={() => setMuted(current => !current)}
            >
              {muted ? (
                <MicOff size={19} color="#9CA5CF" />
              ) : (
                <Mic size={19} color="#9CA5CF" />
              )}
            </Button>
            <Button
              variant="secondary"
              onPress={() => {
                setSpokenWords(0);
                setPhase('speaking');
              }}
            >
              <Volume2 size={18} color="#9CA5CF" />
              <Text>Sample reply</Text>
            </Button>
            <Button
              variant="destructive"
              size="icon"
              accessibilityLabel="End demo call"
              onPress={() => setPhase('ended')}
            >
              <PhoneOff size={19} color="#FFFFFF" />
            </Button>
          </>
        )}
      </View>
    </View>
  );
}

const meta = { title: 'Phone/Voice', component: VoiceControls } satisfies Meta<
  typeof VoiceControls
>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Listening: Story = {};
export const Responding: Story = { args: { startSpeaking: true } };
