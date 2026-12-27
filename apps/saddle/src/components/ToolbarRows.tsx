import GripVertical from 'lucide-react-native/icons/grip-vertical';
import Menu from 'lucide-react-native/icons/menu';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Platform, Pressable, View, type ScrollViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAppFontScale } from '../hooks/useAppFontScale';
import { toolbarLabel, type ToolbarItem, type ToolbarLayout } from '../lib/terminalToolbar';
import { useTheme } from '../theme';
import { Text } from './ui/text';

export interface ToolbarViewport {
  scroll: ScrollViewInstance | null;
  top: number;
  height: number;
  offset: number;
}

interface Props {
  items: ToolbarItem[];
  section: keyof ToolbarLayout;
  viewport: RefObject<ToolbarViewport>;
  agentName: (id: string) => string;
  edit: (item: ToolbarItem) => void;
  reorder: (items: ToolbarItem[]) => void;
  setDragging: (active: boolean) => void;
  onLayout: (bottom: number) => void;
}

const Handle = Platform.OS === 'ios' ? Menu : GripVertical;

export function ToolbarRows({ items, section, viewport, agentName, edit, reorder, setDragging, onLayout }: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const height = Math.ceil(60 * Math.max(1, useAppFontScale()));
  const listTop = useRef(0);
  const gesture = useRef<{ from: number; start: number; y: number; to: number } | null>(null);
  const [lifted, setLifted] = useState<{ index: number; dy: number; to: number }>();
  const frame = useRef<number | undefined>(undefined);

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= items.length) return;
    const result = [...items];
    result.splice(from, 1);
    result.splice(to, 0, items[from]);
    reorder(result);
  }

  // Keep the grabbed row under the finger even while the viewport moves.
  function update() {
    const drag = gesture.current;
    if (!drag) return;
    const view = viewport.current;
    const dy = Math.max(-drag.from * height, Math.min((items.length - 1 - drag.from) * height,
      drag.y + view.offset - drag.start));
    drag.to = drag.from + Math.round(dy / height);
    setLifted({ index: drag.from, dy, to: drag.to });
  }

  function autoScroll() {
    const drag = gesture.current;
    if (!drag) return;
    const view = viewport.current;
    const y = drag.y - view.top;
    const max = listTop.current + items.length * height - view.height;
    if (view.height && ((y < 56 && view.offset > listTop.current) || (y > view.height - 56 && view.offset < max))) {
      view.offset = y < 56 ? Math.max(listTop.current, view.offset - 6) : Math.min(max, view.offset + 6);
      view.scroll?.scrollTo({ y: view.offset, animated: false });
      update();
    }
    frame.current = requestAnimationFrame(autoScroll);
  }

  useEffect(() => () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
  }, []);

  function finish(commit: boolean) {
    const drag = gesture.current;
    gesture.current = null;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    setLifted(undefined);
    setDragging(false);
    if (drag && commit) move(drag.from, drag.to);
  }

  return (
    <View onLayout={event => { listTop.current = event.nativeEvent.layout.y; onLayout(listTop.current + items.length * height); }}>
      {items.map((item, index) => {
        const name = toolbarLabel(item);
        const pinned = item.pins.length > 0;
        const scope = pinned ? item.pins.map(agentName).join(', ') : t('toolbar.all');
        const active = lifted?.index === index;
        let translateY = 0;
        if (lifted) {
          if (active) translateY = lifted.dy;
          else if (index > lifted.index && index <= lifted.to) translateY = -height;
          else if (index < lifted.index && index >= lifted.to) translateY = height;
        }
        return (
          <View key={item.id} className="flex-row items-center rounded-xl border border-border bg-card"
            style={{ height: height - 4, marginBottom: 4, zIndex: active ? 1 : 0,
              ...(active && { borderColor: colors.primary }), transform: [{ translateY }] }}>
            <Pressable testID={`toolbar-edit-${section}-${index}`} accessibilityRole="button"
              accessibilityLabel={t('toolbar.edit', { name })} accessibilityHint={scope}
              className="h-full flex-1 flex-row items-center gap-3 px-3 active:opacity-60" onPress={() => edit(item)}>
              <View className="max-w-[65%] rounded-md border border-border bg-muted px-2 py-1">
                <Text numberOfLines={1} adjustsFontSizeToFit className="text-sm font-semibold">{name}</Text>
              </View>
              <Text className={pinned ? 'flex-1 text-sm text-primary' : 'flex-1 text-sm text-muted-foreground'}
                numberOfLines={2}>{scope}</Text>
            </Pressable>
            <View accessible accessibilityRole="adjustable" accessibilityLabel={t('toolbar.reorder', { name })}
              accessibilityValue={{ min: 1, now: index + 1, max: items.length }}
              accessibilityActions={[{ name: 'decrement' }, { name: 'increment' }]}
              onAccessibilityAction={({ nativeEvent }) => move(index, index + (nativeEvent.actionName === 'increment' ? 1 : -1))}
              testID={`toolbar-handle-${section}-${index}`} className="h-full w-14 items-center justify-center"
              onStartShouldSetResponder={() => true}
              onResponderTerminationRequest={() => false}
              onResponderGrant={({ nativeEvent: { pageY } }) => {
                gesture.current = { from: index, start: pageY + viewport.current.offset, y: pageY, to: index };
                setDragging(true);
                update();
                autoScroll();
                return true;
              }}
              onResponderMove={({ nativeEvent: { pageY } }) => {
                if (!gesture.current) return;
                gesture.current.y = pageY;
                update();
              }}
              onResponderRelease={() => finish(true)} onResponderTerminate={() => finish(false)}>
              <Handle size={22} color={active ? colors.primary : colors.textSecondary} />
            </View>
          </View>
        );
      })}
    </View>
  );
}
