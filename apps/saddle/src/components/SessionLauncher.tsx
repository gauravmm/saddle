import ArrowUp from 'lucide-react-native/icons/arrow-up';
import Check from 'lucide-react-native/icons/check';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Folder from 'lucide-react-native/icons/folder';
import SquareTerminal from 'lucide-react-native/icons/square-terminal';
import Trash from 'lucide-react-native/icons/trash-2';
import X from 'lucide-react-native/icons/x';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RuntimeAgentKind, RuntimeRemoteDirectoryListing } from 'react-native-saddle-ssh';

import { useCommittedCallbacks } from '../hooks/useCommittedCallbacks';
import type { HerdQueueAgent, HerdHostQueue } from '../herdQueue';
import { feedTargetHeight } from '../lib/listStyles';
import { cn } from '../lib/utils';
import { parentRemotePath, sortRemoteEntries } from '../lib/remoteFiles';
import { agentKinds, agentNames, detectAgents, launcherCache, type LauncherChoice, type LauncherRemote } from '../services/sessionLauncher';
import { AgentTypeIcon } from './AgentTypeIcon';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

interface Picker {
  rows: readonly HerdQueueAgent[];
  pick: (spaceId?: string) => void;
  remove: (spaceId: string) => Promise<void>;
}

interface Props {
  host: HerdHostQueue;
  remote?: LauncherRemote;
  preferred: string;
  busy: boolean;
  onClose: () => void;
  onCreate: Picker | { folder: (path: string, choice: LauncherChoice) => Promise<void> } | { space: string; add: (choice: LauncherChoice) => Promise<void> };
}

function useAgentChoice(id: string, remote: LauncherRemote | undefined, preferred: string) {
  const cache = useMemo(() => launcherCache(id), [id]);
  const [choice, setChoice] = useState<LauncherChoice>();
  const [available, setAvailable] = useState<RuntimeAgentKind[]>();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const revision = useRef<symbol | undefined>(undefined);
  const [savedChoice, setSavedChoice] = useState<LauncherChoice>();

  const refresh = useCallback(async () => {
    if (!remote) return;
    const request = Symbol();
    revision.current = request;
    setChecking(true);
    setFailed(false);
    try {
      const agents = await detectAgents(remote);
      if (request !== revision.current) return;
      setAvailable(agents);
      cache.save(agents);
    } catch {
      if (request === revision.current) setFailed(true);
    } finally {
      if (request === revision.current) setChecking(false);
    }
  }, [cache, remote]);

  useEffect(() => {
    if (!remote) return;
    const request = Symbol();
    revision.current = request;
    void cache.read().then(saved => {
      if (request !== revision.current) return;
      setSavedChoice(saved.choice);
      setAvailable(saved.detected);
      if (!saved.detected) void refresh();
    }, () => {
      if (request === revision.current) void refresh();
    });
    return () => { revision.current = undefined; };
  }, [cache, remote, refresh]);

  const selected = choice ?? savedChoice ?? available?.find(kind => kind === preferred) ?? 'shell';
  function select(next: LauncherChoice) {
    setChoice(next);
    cache.select(next);
    if (next !== 'shell' && !available?.includes(next) && !checking) void refresh();
  }
  return { selected, select, available, checking, failed };
}

function ChoiceIcon({ value }: { value: LauncherChoice }) {
  return value === 'shell' ? <Icon as={SquareTerminal} size={18} /> : <AgentTypeIcon agent={value} />;
}

export function SessionLauncher({ host, remote, preferred, busy, onClose, onCreate }: Props) {
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(false);
  const picking = 'pick' in onCreate;
  const { selected, select, available, checking, failed } = useAgentChoice(host.profileId ?? host.id, picking ? undefined : remote, preferred);
  const name = (value: LauncherChoice) => value === 'shell' ? t('launcher.shell') : agentNames[value];
  const missing = (value: LauncherChoice) => value !== 'shell' && available !== undefined && !available.includes(value);
  const choices: LauncherChoice[] = ['shell', ...agentKinds];
  choices.sort((a, b) => Number(missing(a)) - Number(missing(b)));
  // Keep the sheet mounted through UIKit dismissal. Navigating first can
  // leave an empty modal intercepting all touches on the new terminal.
  const [pendingLaunch, setPendingLaunch] = useState<{ choice: LauncherChoice; path?: string }>();
  const adding = 'add' in onCreate;
  const launch = ({ choice, path }: { choice: LauncherChoice; path?: string }) => {
    if (path !== undefined && 'folder' in onCreate) return onCreate.folder(path, choice);
    if (path === undefined && adding) return onCreate.add(choice);
  };
  const start = (path?: string) => {
    const request = { choice: selected, path };
    if (Platform.OS === 'ios') setPendingLaunch(request);
    else return launch(request);
  };
  const back = () => {
    if (busy) return;
    if (expanded) setExpanded(false);
    else onClose();
  };
  return (
    <Modal animationType="fade" onRequestClose={back} transparent statusBarTranslucent
      visible={!pendingLaunch} onDismiss={() => {
        if (pendingLaunch) void launch(pendingLaunch);
      }}>
      <View className="flex-1 justify-end bg-black/50 ios:bg-black/30">
        <Pressable accessibilityLabel={t('herd.closeTabLauncher')} className="flex-1" disabled={busy} onPress={onClose} />
        <View className="w-full max-w-xl self-center rounded-t-3xl ios:rounded-t-[34px] bg-background px-4 pt-3"
          style={{ paddingBottom: Math.max(16, bottom), height: picking || adding && !expanded ? undefined : '85%', maxHeight: picking ? '85%' : 720 }}>
          {picking ? (
            <SpacePicker host={host} {...onCreate} busy={busy} onClose={onClose} />
          ) : <>
          <View className="mb-3 flex-row items-center">
            <View className="min-w-0 flex-1 px-2">
              <Text className="text-xl font-semibold">{adding ? t('herd.addPane') : t('launcher.title')}</Text>
              <Text className="text-sm text-muted-foreground" numberOfLines={1}>{adding ? `${onCreate.space} · ${host.label}` : host.label}</Text>
            </View>
            {busy && <ActivityIndicator />}
            <Button variant="ghost" size="icon" className="size-12 rounded-full ios:bg-secondary" accessibilityLabel={t('herd.closeTabLauncher')} disabled={busy} onPress={onClose}>
              <Icon as={X} size={20} />
            </Button>
          </View>
          <Button accessibilityLabel={t('launcher.choose')} accessibilityState={{ expanded }}
            accessibilityValue={{ text: name(selected) }} testID="launcher-agent"
            className="h-14 justify-start rounded-xl ios:bg-card ios:border-0" variant="outline" disabled={busy} onPress={() => setExpanded(!expanded)}>
            <Text className="mr-2 text-muted-foreground">{t('herd.agent')}</Text>
            <ChoiceIcon value={selected} />
            <Text className="flex-1 font-semibold">{name(selected)}</Text>
            {checking ? <ActivityIndicator /> : missing(selected) && <Text className="text-xs text-muted-foreground">{t('launcher.missing')}</Text>}
            <Icon as={ChevronDown} size={18} style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }} />
          </Button>
          {failed && <Text className="px-3 py-2 text-sm text-muted-foreground">{t('launcher.checkFailed')}</Text>}
          {expanded && <ScrollView className="mt-1 rounded-xl border border-border ios:border-0 bg-card py-1">
            {choices.map(value => (
              <Button key={value} accessibilityLabel={name(value)} accessibilityState={{ selected: selected === value }}
                accessibilityHint={missing(value) ? t('launcher.checkAgain') : undefined}
                variant="ghost" className="h-12 justify-start gap-3" onPress={() => { select(value); setExpanded(false); }}>
                <ChoiceIcon value={value} />
                <Text className={missing(value) ? 'flex-1 text-muted-foreground' : 'flex-1'}>{name(value)}</Text>
                {missing(value) && <Text className="text-xs text-muted-foreground">{t('launcher.missing')}</Text>}
                {selected === value && <Icon as={Check} size={18} />}
              </Button>
            ))}
          </ScrollView>}
          {adding ? !expanded && (
            <Button className="my-3 h-12 rounded-full" disabled={busy} accessibilityLabel={t('launcher.startHere', { agent: name(selected) })}
              onPress={() => start()}>
              <Text>{t('launcher.startHere', { agent: name(selected) })}</Text>
            </Button>
          ) : <View className="mt-3 flex-1" style={{ display: expanded ? 'none' : 'flex' }}>
            <FolderBrowser remote={remote} busy={busy} action={t('launcher.startHere', { agent: name(selected) })}
              onCreate={start} />
          </View>}
          </>}
        </View>
      </View>
    </Modal>
  );
}

function SpacePicker({ host, rows, pick, remove, busy, onClose }: Picker & Pick<Props, 'host' | 'busy' | 'onClose'>) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<string>();
  const target = feedTargetHeight(Platform.OS);
  // Search and collapse apply only to the feed. A pane can arrive before the
  // corresponding workspace or tab count is refreshed.
  const observed = new Map<string, number>();
  for (const { hostId, agent } of rows) {
    if (hostId === host.id) observed.set(agent.workspace_id, (observed.get(agent.workspace_id) ?? 0) + 1);
  }
  const spaces = host.workspaces.map(space => ({
    id: space.workspace_id,
    label: space.label || t('herd.untitledSpace'),
    count: Math.max(space.pane_count, observed.get(space.workspace_id) ?? 0),
  }));
  const empty = spaces.find(space => space.id === pending && space.count === 0);
  const { confirm } = useCommittedCallbacks({
    confirm: (id: string) => {
      if (!busy && empty?.id === id) return remove(id);
    },
  });
  useEffect(() => {
    if (pending && !empty) setPending(undefined);
  }, [empty, pending]);
  if (empty) return (
    <View className="gap-4 py-2">
      <Text accessibilityRole="header" className="text-xl font-semibold">{t('launcher.removeTitle')}</Text>
      <Text>{t('launcher.removeBody', { space: empty.label, host: host.label })}</Text>
      <View className="flex-row gap-2">
        <Button className="h-12 flex-1" variant="outline" disabled={busy} onPress={() => setPending(undefined)}>
          <Text>{t('common.cancel')}</Text>
        </Button>
        <Button className="h-12 flex-1" variant="destructive" accessibilityLabel={t('common.remove')} disabled={busy}
          onPress={() => confirm(empty.id)}>
          <Text>{t('common.remove')}</Text>
        </Button>
      </View>
    </View>
  );
  return (
    <>
      <Text accessibilityRole="header" className="mb-3 px-2 text-xl font-semibold">{host.label}</Text>
      <Button className="h-12 rounded-full" accessibilityLabel={t('launcher.title')} testID="launcher-new-session"
        onPress={() => pick()}>
        <Text>{t('launcher.title')}</Text>
      </Button>
      {spaces.length > 0 && <>
        <Text className="mb-2 mt-4 px-2 font-semibold">{t('launcher.existing')}</Text>
        <ScrollView className="shrink rounded-xl bg-card">
          {spaces.map(({ id, label, count }) => (
            <View className="flex-row items-center" key={id}>
              <Pressable accessibilityRole="button" testID="launcher-add-pane" style={{ minHeight: target }} className="flex-1 flex-row items-center gap-2 px-3"
                accessibilityLabel={t('herd.addPaneTo', { space: label, host: host.label })}
                accessibilityValue={{ text: count ? t('launcher.panes', { count }) : t('herd.noPanes') }}
                onPress={() => pick(id)}>
                <Text className="flex-1" numberOfLines={2}>{label}</Text>
                <Text className="text-sm text-muted-foreground">{count ? t('launcher.panes', { count }) : t('herd.noPanes')}</Text>
              </Pressable>
              <View style={{ width: target, height: target }} testID="launcher-delete-column">
                {count === 0 && <Button variant="ghost" size="icon" style={{ width: target, height: target }}
                  accessibilityLabel={t('launcher.removeEmpty', { space: label })} onPress={() => setPending(id)}>
                  <Icon as={Trash} size={17} className="text-muted-foreground" />
                </Button>}
              </View>
            </View>
          ))}
        </ScrollView>
      </>}
      <Button variant="ghost" className="mt-2 h-12" onPress={onClose}><Text>{t('common.cancel')}</Text></Button>
    </>
  );
}

function FolderBrowser({ remote, busy, action, onCreate }: {
  remote?: LauncherRemote;
  busy: boolean;
  action: string;
  onCreate: (path: string) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [listing, setListing] = useState<RuntimeRemoteDirectoryListing>();
  const [path, setPath] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setFailed(!remote);
    setListing(undefined);
    if (remote) void remote.listDirectory(path).then(result => {
      if (!current) return;
      const folders = result.entries.filter(entry => entry.kind === 'directory' && entry.name !== '.' && entry.name !== '..');
      setListing({ path: result.path, entries: sortRemoteEntries(folders) });
    }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [remote, path, attempt]);
  const directory = listing?.path ?? path;
  return (
    <>
      <View className="mb-2 flex-row items-center rounded-xl bg-muted ios:bg-card">
        <Button accessibilityLabel={t('launcher.up')} variant="ghost" size="icon" className="size-12"
          disabled={busy || !directory || directory === '/'} onPress={() => directory && setPath(parentRemotePath(directory))}>
          <Icon as={ArrowUp} size={18} className="ios:text-primary" />
        </Button>
        <Text numberOfLines={2} ellipsizeMode="middle" className="min-w-0 flex-1 pr-3 font-mono text-sm">{directory || '~'}</Text>
      </View>
      {failed ? (
        <View className="flex-1 items-center gap-2 py-5">
          <Text accessibilityRole="alert">{t('launcher.readFailed')}</Text>
          <Button variant="outline" onPress={() => setAttempt(value => value + 1)}><Text>{t('launcher.retry')}</Text></Button>
        </View>
      ) : !listing ? <ActivityIndicator className="flex-1" /> : (
        <FlatList key={listing.path} data={listing.entries} className="flex-1 ios:rounded-xl" keyExtractor={entry => entry.path}
          ListEmptyComponent={<Text className="py-6 text-center text-muted-foreground">{t('launcher.empty')}</Text>}
          renderItem={({ item, index }) => (
            <Button
              variant="ghost"
              className={cn(
                'h-12 justify-start px-3 ios:bg-card ios:rounded-none',
                index === listing.entries.length - 1
                  ? 'ios:rounded-b-xl'
                  : 'ios:border-b-hairline ios:border-border',
              )}
              disabled={busy}
              accessibilityLabel={item.name}
              onPress={() => setPath(item.path)}
            >
              <Icon as={Folder} size={18} className="ios:text-primary" />
              <Text numberOfLines={1} className="flex-1 ios:text-[17px] ios:font-normal">{item.name}</Text>
              <Icon as={ChevronRight} size={16} className="ios:text-muted-foreground" />
            </Button>
          )} />
      )}
      <Button className="mt-3 h-12 rounded-full" disabled={!listing || busy} accessibilityLabel={action}
        onPress={() => listing && onCreate(listing.path)}>
        <Text>{action}</Text>
      </Button>
    </>
  );
}
