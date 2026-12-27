import { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { agentKinds, agentNames } from '../lib/agentKinds';
import {
  defaultToolbar, toolbarCanModify, toolbarKeys, toolbarLabel, visibleToolbar,
  type ToolbarItem, type ToolbarLayout, type ToolbarModifier,
} from '../lib/terminalToolbar';
import { ConfirmationPopup } from './ConfirmationPopup';
import type { TerminalControlUsage } from '../lib/terminalControls';
import { ToolbarRows, type ToolbarViewport } from './ToolbarRows';
import { Button } from './ui/button';
import { Text } from './ui/text';

type Section = keyof ToolbarLayout;
type Mode = Exclude<Section, 'tools'>;
const agents = [...agentKinds, 'shell'];
const modifiers: ToolbarModifier[] = ['ctrl', 'shift', 'alt'];

interface Props {
  usage?: TerminalControlUsage;
  layout?: ToolbarLayout;
  onChange: (layout: ToolbarLayout | undefined) => void;
  onClose: () => void;
}

export function TerminalToolbarEditor({ usage, layout = defaultToolbar(usage), onChange, onClose }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('full');
  const [editing, setEditing] = useState<{ section: Section; item?: ToolbarItem }>();
  const [confirm, setConfirm] = useState(false);
  const [dragging, setDragging] = useState(false);
  const viewport = useRef<ToolbarViewport>({ scroll: null, height: 0, top: 0, offset: 0 });
  const reveal = useRef<Section | null>(null);
  const names: Record<string, string> = { ...agentNames, shell: t('launcher.shell') };
  const agentName = (id: string) => names[id] ?? id;

  function append(section: Section, item: ToolbarItem) {
    const ids = new Set([...layout.full, ...layout.hidden, ...layout.tools].map(entry => entry.id));
    let index = 1;
    while (ids.has(`custom-${index}`)) index++;
    reveal.current = section;
    onChange({ ...layout, [section]: [...layout[section], { ...item, id: `custom-${index}` }] });
  }

  function rows(section: Section) {
    return (
      <ToolbarRows items={layout[section]} section={section} viewport={viewport}
        agentName={agentName} edit={item => setEditing({ section, item })}
        setDragging={setDragging} reorder={items => onChange({ ...layout, [section]: items })}
        onLayout={bottom => {
          if (reveal.current !== section) return;
          reveal.current = null;
          const { scroll, height } = viewport.current;
          scroll?.scrollTo({ y: Math.max(0, bottom - height + 16), animated: true });
        }} />
    );
  }

  function addDivider(section: Section) {
    return (
      <Button className="min-h-12" variant="secondary" size="sm" testID={section === 'tools' ? 'toolbar-tool-divider' : 'toolbar-add-divider'}
        onPress={() => append(section, { id: '', key: 'divider', pins: [], mods: [] })}>
        <Text>{t('toolbar.addDivider')}</Text>
      </Button>
    );
  }

  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View className="flex-1 bg-background" style={{ paddingTop: insets.top, paddingBottom: insets.bottom,
        paddingLeft: insets.left, paddingRight: insets.right }}>
        <View className="w-full max-w-[760px] flex-1 self-center">
          <View className="flex-row items-center justify-between px-4 py-1">
            <Text variant="h3" className="flex-1">{t('toolbar.title')}</Text>
            <Button className="min-h-12" variant="link" testID="toolbar-close" onPress={onClose}><Text>{t('common.close')}</Text></Button>
          </View>
          <ScrollView ref={scroll => { viewport.current.scroll = scroll; }} testID="toolbar-scroll"
            scrollEnabled={!dragging} removeClippedSubviews={false} scrollEventThrottle={16}
            onLayout={({ nativeEvent: { layout: bounds } }) => {
              viewport.current.top = insets.top + bounds.y;
              viewport.current.height = bounds.height;
            }}
            onScroll={event => { if (!dragging) viewport.current.offset = event.nativeEvent.contentOffset.y; }}
            contentContainerClassName="px-4 pb-5">
            <View className="flex-row rounded-xl bg-muted p-1">
              {(['full', 'hidden'] as const).map(value => (
                <Button key={value} testID={'toolbar-' + value} size="sm" className="min-h-12 flex-1 rounded-lg px-1"
                  accessibilityState={{ selected: value === mode }} variant={value === mode ? 'default' : 'ghost'}
                  onPress={() => setMode(value)}>
                  <Text className="text-center text-sm">{t(`toolbar.${value}`)}</Text>
                </Button>
              ))}
            </View>
            <Preview layout={layout} mode={mode} agentName={agentName} />
            <Text variant="large">{t('toolbar.keys')}</Text>
            <Text variant="muted">{t('toolbar.help')}</Text>
            <View className="my-2 flex-row flex-wrap gap-2">
              <Button className="min-h-12" size="sm" testID="toolbar-add" onPress={() => setEditing({ section: mode })}>
                <Text>{t('toolbar.add')}</Text>
              </Button>
              {addDivider(mode)}
            </View>
            {rows(mode)}
            <View className="mt-5 flex-row flex-wrap items-center justify-between gap-2">
              <Text variant="large">{t('toolbar.tools')}</Text>
              {addDivider('tools')}
            </View>
            <Text variant="muted" className="my-2">{t('toolbar.toolsCopy')}</Text>
            {rows('tools')}
          </ScrollView>
          <Button variant="ghost" testID="toolbar-reset" className="min-h-12 border-t border-border" onPress={() => setConfirm(true)}>
            <Text className="text-destructive">{t('toolbar.reset')}</Text>
          </Button>
        </View>
      </View>
      {editing && (
        <ItemEditor {...editing} agentName={agentName} cancel={() => setEditing(undefined)}
          save={value => {
            const { section, item } = editing;
            if (item) {
              const items = layout[section].flatMap(entry => entry.id !== item.id ? [entry] : value ? [value] : []);
              onChange({ ...layout, [section]: items });
            } else if (value) append(section, value);
            setEditing(undefined);
          }} />
      )}
      {confirm && (
        <ConfirmationPopup visible title={t('toolbar.confirm')} copy={t('toolbar.resetCopy')}
          confirmLabel={t('toolbar.restore')} onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            onChange(undefined);
            viewport.current.scroll?.scrollTo({ y: 0 });
          }} />
      )}
    </Modal>
  );
}

type AgentName = { agentName: (id: string) => string };

function Preview({ mode, layout, agentName }: AgentName & { mode: Mode; layout: ToolbarLayout }) {
  const { t } = useTranslation();
  const [agent, setAgent] = useState('codex');
  const [feedback, setFeedback] = useState('');
  const items = visibleToolbar(layout, mode === 'full' ? 'keys' : 'hidden', agent);
  const selected = items.find(entry => entry.id === feedback);
  return (
    <View className="my-3 rounded-2xl bg-slate-950 px-3 py-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-semibold text-white">{t('toolbar.preview')}</Text>
        <Text accessibilityLiveRegion="polite" className="font-mono text-sm text-teal-300">❯ {selected ? toolbarLabel(selected) : '▍'}</Text>
      </View>
      <ScrollView horizontal className="grow-0" accessibilityLabel={t('toolbar.previewAgent')} showsHorizontalScrollIndicator={false}>
        {agents.map(id => (
          <Pressable key={id} testID={'toolbar-agent-' + id} accessibilityRole="button"
            accessibilityLabel={agentName(id)} accessibilityState={{ selected: agent === id }} className="min-h-12 min-w-12 justify-center pr-4"
            onPress={() => { setAgent(id); setFeedback(''); }}>
            <Text className={agent === id ? 'text-sm font-bold text-teal-300' : 'text-sm text-slate-300'}>
              {agent === id ? '● ' : ''}{agentName(id)}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <ScrollView horizontal className="grow-0" contentContainerClassName="items-center gap-1">
        {items.map(entry => entry.key === 'divider'
          ? <View key={entry.id} className="mx-1 h-6 w-px bg-slate-500" />
          : <Pressable key={entry.id} testID={'toolbar-preview-' + entry.id} accessibilityRole="button"
              className="min-h-12 min-w-12 items-center justify-center rounded-md bg-slate-800 px-2 active:bg-slate-600"
              onPress={() => setFeedback(entry.id)}>
              <Text className={entry.pins.length ? 'text-sm font-semibold text-teal-300' : 'text-sm text-white'}>
                {toolbarLabel(entry)}
              </Text>
            </Pressable>)}
      </ScrollView>
    </View>
  );
}

function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter(entry => entry !== value) : [...values, value];
}

function ItemEditor({ item, section, agentName, cancel, save }: AgentName & {
  item?: ToolbarItem; section: Section; cancel: () => void; save: (value?: ToolbarItem) => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<ToolbarItem>(item ?? { id: '', key: 'a', pins: [], mods: [] });
  const { key, pins, mods } = draft;
  const editable = section !== 'tools' && item?.key !== 'divider';
  const title = item ? t('toolbar.edit', { name: toolbarLabel(item) }) : t('toolbar.add');
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={cancel}>
      <View className="flex-1 items-center justify-center bg-black/55 px-4"
        style={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }}>
        <View className="max-h-full w-full max-w-[520px] rounded-3xl bg-card p-4">
          <Text variant="h3">{title}</Text>
          <ScrollView className="my-2 shrink">
            <Text variant="muted" className="mb-2">{t('toolbar.pin')}</Text>
            <View className="flex-row flex-wrap gap-2">
              {['', ...agents].map(id => (
                <Choice key={id} id={'pin-' + (id || 'all')} selected={id ? pins.includes(id) : !pins.length}
                  label={id ? agentName(id) : t('toolbar.all')}
                  onPress={() => setDraft({ ...draft, pins: id ? toggle(pins, id) : [] })} />
              ))}
            </View>
            {editable && <>
              {toolbarCanModify(key) && <>
                <Text variant="muted" className="my-2">{t('toolbar.modifiers')}</Text>
                <View className="flex-row flex-wrap gap-2">
                  {modifiers.map(mod => (
                    <Choice key={mod} id={'mod-' + mod} label={toolbarLabel({ key: mod, mods: [] })}
                      selected={mods.includes(mod)} onPress={() => setDraft({ ...draft, mods: toggle(mods, mod) })} />
                  ))}
                </View>
              </>}
              <Text variant="muted" className="my-2">{t('toolbar.key')} · {toolbarLabel(draft)}</Text>
              <View className="flex-row flex-wrap gap-1">
                {toolbarKeys.filter(value => value !== 'divider').map(value => (
                  <Choice key={value} id={'key-' + value} label={toolbarLabel({ key: value, mods: [] })}
                    selected={key === value} onPress={() => setDraft({ ...draft, key: value,
                      mods: toolbarCanModify(value) ? mods : [] })} />
                ))}
              </View>
            </>}
          </ScrollView>
          <View className="flex-row flex-wrap justify-end gap-1">
            {item && (editable || key === 'divider') && (
              <Button className="min-h-12 min-w-12" testID="toolbar-remove" size="sm" variant="ghost" onPress={() => save()}>
                <Text className="text-destructive">{t('common.remove')}</Text>
              </Button>
            )}
            <Button className="min-h-12" size="sm" variant="secondary" onPress={cancel}><Text>{t('common.cancel')}</Text></Button>
            <Button className="min-h-12 min-w-12" testID="toolbar-save" size="sm" onPress={() => save(draft)}><Text>{t('common.save')}</Text></Button>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Choice({ id, selected, label, onPress }: {
  id: string; selected: boolean; label: string; onPress: () => void;
}) {
  return (
    <Button className="min-h-12 min-w-12" testID={'toolbar-' + id} size="sm" variant={selected ? 'default' : 'outline'}
      accessibilityState={{ selected }} onPress={onPress}>
      <Text className="text-sm">{label}</Text>
    </Button>
  );
}
