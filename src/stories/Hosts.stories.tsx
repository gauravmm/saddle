import type { Meta, StoryObj } from '@storybook/react-native';
import Plus from 'lucide-react-native/icons/plus';
import Server from 'lucide-react-native/icons/server';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import {
  AgentStatusMedallion,
  IconButton,
  ScreenHeader,
  StatusBadge,
  WhipMark,
} from '../components/app-ui';
import { GlassButton } from '../components/GlassControls';
import { GlassSurface } from '../components/GlassSurface';
import { Text } from '../components/ui/text';
import { statusColor, useTheme } from '../theme';
import type { AgentStatus } from '../types';

interface HostFixture {
  name: string;
  address: string;
  agent: AgentStatus;
  latency: number;
}

const hosts: HostFixture[] = [
  {
    name: 'Orchard',
    address: 'dev@orchard.example',
    agent: 'working',
    latency: 18,
  },
  {
    name: 'Workshop',
    address: 'dev@workshop.example',
    agent: 'idle',
    latency: 42,
  },
  { name: 'Relay', address: 'dev@relay.example', agent: 'done', latency: 64 },
];
const spareHost: HostFixture = {
  name: 'Studio',
  address: 'dev@studio.example',
  agent: 'idle',
  latency: 25,
};

function HostList({ empty = false }: { empty?: boolean }) {
  const { colors } = useTheme();
  const [saved, setSaved] = useState(empty ? [] : hosts);
  const [connected, setConnected] = useState<string[]>(
    empty ? [] : ['Orchard', 'Workshop'],
  );
  const addHost = () => setSaved(current => [...current, spareHost]);
  const toggleHost = (name: string) =>
    setConnected(current =>
      current.includes(name)
        ? current.filter(host => host !== name)
        : [...current, name],
    );

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title="Whip"
        subtitle="Demo hosts"
        left={<WhipMark size={40} />}
        right={
          <IconButton
            icon={Plus}
            accessibilityLabel="Add demo host"
            onPress={addHost}
            disabled={saved.includes(spareHost)}
          />
        }
      />
      <ScrollView contentContainerClassName="flex-grow gap-3 p-4">
        {saved.length ? (
          saved.map(host => {
            const online = connected.includes(host.name);
            const status = online ? host.agent : 'idle';
            return (
              <GlassSurface
                key={host.name}
                className="gap-4 rounded-xl border border-border p-4"
              >
                <View className="flex-row items-center gap-3">
                  <AgentStatusMedallion
                    accessibilityLabel={online ? status : 'Offline'}
                    status={status}
                    color={statusColor(status, colors)}
                    icon={online ? undefined : Server}
                    connected={online}
                  />
                  <View className="min-w-0 flex-1">
                    <Text className="text-base font-semibold">{host.name}</Text>
                    <Text
                      className="text-xs text-muted-foreground"
                      numberOfLines={1}
                    >
                      {host.address}
                    </Text>
                  </View>
                  <StatusBadge
                    status={status}
                    label={online ? undefined : 'Offline'}
                    agentStatus={online}
                  />
                </View>
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-xs text-muted-foreground">
                    {online ? `${host.latency} ms · SSH` : 'SSH'}
                  </Text>
                  <GlassButton
                    size="sm"
                    variant={online ? 'outline' : 'default'}
                    onPress={() => toggleHost(host.name)}
                  >
                    <Text>{online ? 'Disconnect' : 'Connect'}</Text>
                  </GlassButton>
                </View>
              </GlassSurface>
            );
          })
        ) : (
          <View className="flex-1 items-center justify-center gap-3">
            <Server color={colors.textSecondary} size={32} />
            <Text className="text-xl font-semibold">No demo hosts</Text>
            <GlassButton onPress={addHost}>
              <Text>Add demo host</Text>
            </GlassButton>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const meta = { title: 'Phone/Hosts', component: HostList } satisfies Meta<
  typeof HostList
>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SavedHosts: Story = {};
export const Empty: Story = { render: () => <HostList empty /> };
