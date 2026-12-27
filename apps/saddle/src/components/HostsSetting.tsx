import Pencil from 'lucide-react-native/icons/pencil';
import Server from 'lucide-react-native/icons/server';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useSectionExpansion } from '../hooks/useSectionExpansion';
import { DEFAULT_SSH_PORT, hostDisplayName } from '../lib/hostProfiles';
import type { HostProfile, KnownHost } from '../types';
import { hapticPress } from './app-ui';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

function normalizeHost(host: string) {
  return host.trim().replace(/^\[(.*)\]$/, '$1').toLowerCase();
}

export function HostsSetting({ savedHosts, knownHosts, onEditHost, onManageKnownHosts }: {
  knownHosts: readonly KnownHost[] | null;
  onManageKnownHosts: () => void;
  savedHosts: readonly HostProfile[];
  onEditHost: (host: HostProfile) => void;
}) {
  const { t } = useTranslation();
  const { expanded, toggleExpanded } = useSectionExpansion('hosts');

  return (
    <CollapsibleSectionCard title={t('hosts.title')} icon={Server}
      description={t('hosts.count', { count: savedHosts.length })}
      expanded={expanded} onToggle={toggleExpanded}>
      {expanded && savedHosts.length === 0 ? (
        <Text className="p-4 text-muted-foreground">{t('hosts.empty')}</Text>
      ) : null}
      {expanded && savedHosts.map(host => {
        const name = hostDisplayName(host);
        const address = host.host.includes(':') && !host.host.startsWith('[') ? `[${host.host}]` : host.host;
        const port = host.port.trim() || DEFAULT_SSH_PORT;
        const endpoint = `${host.username}@${address}:${port}`;
        const hostname = normalizeHost(host.host);
        const count = knownHosts?.filter(key =>
          key.port === Number(port) && normalizeHost(key.host) === hostname,
        ).length;
        const trust = count === undefined ? undefined : t('hosts.trustedKeys', { count });
        return (
          <Button key={host.id} size="content" variant="ghost"
            className="min-h-16 w-full justify-start rounded-none px-4 py-3"
            accessibilityLabel={t('hosts.edit', { host: name })}
            accessibilityValue={{ text: trust ? `${endpoint}, ${trust}` : endpoint }}
            onPress={hapticPress(() => onEditHost(host))}>
            <View className="min-w-0 flex-1">
              <Text className="font-semibold" numberOfLines={1}>{name}</Text>
              <Text className="text-sm text-muted-foreground" numberOfLines={1} ellipsizeMode="middle">{endpoint}</Text>
              {trust ? <Text className="text-xs text-muted-foreground">{trust}</Text> : null}
            </View>
            <Icon as={Pencil} size={18} className="text-muted-foreground" />
          </Button>
        );
      })}
      <Button size="content" variant="ghost" className="min-h-12 rounded-none border-t border-border px-4 py-3"
        accessibilityLabel={t('settings.knownHosts')} onPress={hapticPress(onManageKnownHosts)}>
        <Text className="text-primary">{t('settings.knownHosts')}</Text>
      </Button>
    </CollapsibleSectionCard>
  );
}
