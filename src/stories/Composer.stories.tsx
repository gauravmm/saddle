import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { ScreenHeader } from '../components/app-ui';
import { GlassSurface } from '../components/GlassSurface';
import { Text } from '../components/ui/text';
import { FixtureComposer } from './FixtureComposer';

function Composer({ initialDraft = '' }: { initialDraft?: string }) {
  const [messages, setMessages] = useState<string[]>([]);
  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title="Message composer"
        subtitle="Offline draft and send"
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="flex-grow justify-end gap-2 p-4"
        keyboardShouldPersistTaps="handled"
      >
        {messages.map((message, index) => (
          <GlassSurface
            key={`${index}-${message}`}
            className="max-w-[90%] self-end rounded-xl border border-border p-3"
          >
            <Text>{message}</Text>
          </GlassSurface>
        ))}
      </ScrollView>
      <FixtureComposer
        initialDraft={initialDraft}
        onSend={message => setMessages(current => [...current, message])}
      />
    </View>
  );
}

const meta = { title: 'Phone/Composer', component: Composer } satisfies Meta<
  typeof Composer
>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const Draft: Story = {
  args: { initialDraft: 'Please check the keyboard overlay on small screens.' },
};
