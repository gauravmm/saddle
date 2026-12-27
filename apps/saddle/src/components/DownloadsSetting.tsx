import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, View } from 'react-native';
import Download from 'lucide-react-native/icons/download';
import ListX from 'lucide-react-native/icons/list-x';
import { useTranslation } from 'react-i18next';
import { useSectionExpansion } from '../hooks/useSectionExpansion';
import { canRemoveDownload, isActiveDownload, remoteDownloads, type RemoteDownload } from '../services/remoteDownloads';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import { ConfirmationPopup } from './ConfirmationPopup';
import { GlassButton } from './GlassControls';
import { SwipeableDeleteRow } from './SwipeableDeleteRow';
import { RemoteDownloadProgress } from './RemoteDownloadProgress';
import { Text } from './ui/text';

type DownloadStore = Pick<typeof remoteDownloads,
  'snapshot' | 'subscribe' | 'retentionDays' | 'refreshHistory' | 'removeFromHistory' |
  'clearHistory' | 'setRetentionDays' | 'open' | 'cancel' | 'retry'>;

export function DownloadsSetting({ store = remoteDownloads }: { store?: DownloadStore }) {
  const { t } = useTranslation();
  const { expanded, toggleExpanded } = useSectionExpansion('downloads');
  return <CollapsibleSectionCard title={t('downloads.title')} icon={Download} expanded={expanded} onToggle={toggleExpanded}>
    {expanded ? <DownloadsList store={store} /> : null}
  </CollapsibleSectionCard>;
}

function DownloadsList({ store }: { store: DownloadStore }) {
  const { t } = useTranslation();
  const items = useSyncExternalStore(store.subscribe, store.snapshot);
  const retentionDays = useSyncExternalStore(store.subscribe, store.retentionDays);
  const [removeTarget, setRemoveTarget] = useState<RemoteDownload | 'all'>();
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { void store.refreshHistory().catch(reason => setError(String(reason))); }, [store]);
  const run = (action: () => Promise<void>) => { setError(undefined); void action().catch(reason => setError(String(reason))); };
  const changeRetention = async (days: number) => {
    setSaving(true);
    try {
      await store.setRetentionDays(days);
    } finally {
      setSaving(false);
    }
  };
  const remove = async (item: RemoteDownload | 'all') => {
    setDeleting(true);
    try {
      if (item === 'all') await store.clearHistory();
      else await store.removeFromHistory(item.id);
    } finally {
      setRemoveTarget(undefined);
      setDeleting(false);
    }
  };
  return <>
    <View className="gap-2 border-b border-border p-3">
      <Text className="font-semibold">{t('downloads.autoClear')}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('downloads.autoClear')} className="flex-row flex-wrap gap-1">
        {[0, 1, 7, 30, 90].map(days => {
          const label = days === 0 ? t('downloads.never') : t('downloads.days', { count: days });
          const selected = days === retentionDays;
          return <GlassButton key={days} role="radio" accessibilityRole="radio" accessibilityLabel={label}
            accessibilityState={{ checked: selected, selected }} variant={selected ? 'default' : 'secondary'}
            className="min-h-12 min-w-12 rounded-full px-3" disabled={saving || deleting}
            onPress={() => { if (!selected) run(() => changeRetention(days)); }}>
            <Text>{label}</Text>
          </GlassButton>;
        })}
      </View>
      <Text className="text-xs text-muted-foreground">{t('downloads.clearCopy')}</Text>
      {items.some(canRemoveDownload) ? <GlassButton accessibilityLabel={t('downloads.clear')}
        variant="secondary" className="min-h-12 min-w-12 rounded-full" disabled={deleting || saving}
        onPress={() => setRemoveTarget('all')}>
        <Text>{t('downloads.clear')}</Text>
      </GlassButton> : null}
    </View>
    {error ? <Text accessibilityRole="alert" className="p-3 text-destructive">{error}</Text> : null}
    {items.length === 0 ? <Text className="p-4 text-muted-foreground">{t('downloads.empty')}</Text> : null}
    {items.some(item => !item.busy && !isActiveDownload(item)) ?
      <Text className="px-3 pt-3 text-xs text-muted-foreground">{t('downloads.swipeHint')}</Text> : null}
    {items.map(item => <SwipeableDeleteRow key={item.id} name={item.name} deleting={deleting && removeTarget !== 'all' && removeTarget?.id === item.id}
      disabled={deleting || saving || item.busy === true || isActiveDownload(item)}
      removeAction={{ accessibilityLabel: t('downloads.removeHistoryTitle', { name: item.name }), icon: ListX }}
      onDelete={() => setRemoveTarget(item)}>
      {({ actionsOpen, closeActions }) => <View className="bg-background">
        <Pressable className="gap-2 p-3" accessible={item.phase === 'completed'} accessibilityRole={item.phase === 'completed' ? 'button' : undefined}
          accessibilityLabel={`${item.name}, ${item.hostId}`}
          accessibilityHint={item.phase === 'completed' ? t('files.openInFileBrowser') : undefined}
          onPress={() => { if (actionsOpen) closeActions(); else if (item.phase === 'completed') run(() => store.open(item.id)); }}>
          <View className="gap-0.5">
            <Text className="font-semibold" numberOfLines={1}>{item.name}</Text>
            <Text className="text-xs text-muted-foreground" numberOfLines={1}>{item.hostId} · {item.remotePath}</Text>
          </View>
          <RemoteDownloadProgress embedded progress={item} onCancel={() => run(() => store.cancel(item.id))}
            onRetry={() => run(() => store.retry(item.id))}
            onChooseDestination={() => run(() => store.retry(item.id, true))} />
          {isActiveDownload(item) ? <Text className="text-xs text-muted-foreground">{t('downloads.backgroundCopy')}</Text> : null}
        </Pressable>
      </View>}
    </SwipeableDeleteRow>)}
    {removeTarget ? (
      <ConfirmationPopup
        visible
        busy={deleting}
        icon={ListX}
        title={removeTarget === 'all' ? t('downloads.clearTitle') : t('downloads.removeHistoryTitle', { name: removeTarget.name })}
        copy={removeTarget === 'all' ? t('downloads.clearCopy') : t('downloads.removeHistoryCopy')}
        confirmLabel={removeTarget === 'all' ? t('downloads.clear') : t('common.remove')}
        onCancel={() => setRemoveTarget(undefined)}
        onConfirm={() => run(() => remove(removeTarget))}
      />
    ) : null}
  </>;
}
