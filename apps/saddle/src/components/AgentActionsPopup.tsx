import type { LucideIcon } from 'lucide-react-native';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Copy from 'lucide-react-native/icons/copy';
import Info from 'lucide-react-native/icons/info';
import Mail from 'lucide-react-native/icons/mail';
import Pencil from 'lucide-react-native/icons/pencil';
import Pin from 'lucide-react-native/icons/pin';
import Plus from 'lucide-react-native/icons/plus';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import Trash from 'lucide-react-native/icons/trash-2';
import X from 'lucide-react-native/icons/x';
import { useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { AgentControlView } from 'react-native-saddle-ssh';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { APP_FROSTED_GLASS_SURFACE_PROPS } from '../lib/appGlass';
import { feedTargetHeight } from '../lib/listStyles';
import { copyTextWithHaptic } from '../services/interactionFeedback';
import type { AgentSessionInfo } from '../types';
import { hapticPress } from './app-ui';
import { GlassSurface } from './GlassSurface';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Switch } from './ui/switch';
import { Text } from './ui/text';

const SUPPORTED_AGENTS = new Set(['claude', 'codex', 'opencode']);
const rowStyle = { minHeight: feedTargetHeight(Platform.OS) };

interface Props {
  corePinned?: boolean;
  onPinChange?: (pinned: boolean) => void;
  onMarkUnread?: () => void;
  visible: boolean;
  label: string;
  context: string;
  agentName: string;
  kind?: string;
  session?: AgentSessionInfo;
  preference?: AgentControlView;
  busy: boolean;
  onClose: () => void;
  onCopy?: () => void;
  onRestart?: () => void;
  onEditSpace?: () => void;
  onCloseSpace?: () => void;
}

type Destination = 'onCopy' | 'onRestart' | 'onEditSpace' | 'onCloseSpace';

export function AgentActionsPopup(props: Props) {
  const { t } = useTranslation();
  const { visible, busy, onClose } = props;
  const { bottom } = useSafeAreaInsets();
  // iOS can present the next modal only after the sheet has dismissed.
  const [pending, setPending] = useState<Destination>();
  const route = (key: Destination) => props[key] && (() => {
    if (Platform.OS === 'ios') setPending(key);
    else props[key]?.();
  });
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal
      animationType="fade"
      onRequestClose={close}
      statusBarTranslucent
      transparent
      visible={visible && !pending}
      onDismiss={() => {
        if (!pending) return;
        setPending(undefined);
        const action = visible && props[pending];
        if (action) action();
        else onClose();
      }}
    >
      <View className="flex-1 items-center justify-end">
        <Pressable
          accessibilityLabel={t('common.close')}
          className="absolute inset-0 bg-black/55"
          disabled={busy}
          onPress={close}
        />
        <GlassSurface
          {...APP_FROSTED_GLASS_SURFACE_PROPS}
          accessibilityViewIsModal
          className="max-h-[90%] w-full max-w-[560px] rounded-t-[28px] px-5 pt-4"
          style={{ paddingBottom: Math.max(16, bottom) }}
        >
          {visible && (
            <ScrollView bounces={false}>
              <AgentActionsContent
                {...props}
                onCopy={route('onCopy')}
                onRestart={route('onRestart')}
                onEditSpace={route('onEditSpace')}
                onCloseSpace={route('onCloseSpace')}
              />
            </ScrollView>
          )}
        </GlassSurface>
      </View>
    </Modal>
  );
}

function ActionRow({ icon, label, onPress, disabled, expanded, next, destructive }: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled: boolean;
  expanded?: boolean;
  next?: boolean;
  destructive?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={hapticPress(onPress)}
      style={rowStyle}
      className="flex-row items-center gap-3 py-2 active:opacity-60 disabled:opacity-50"
    >
      <Icon as={icon} size={20} className={destructive ? 'text-destructive' : undefined} />
      <Text className={destructive ? 'flex-1 text-destructive' : 'flex-1'}>{label}</Text>
      {(next || expanded !== undefined) && (
        <Icon as={expanded ? ChevronDown : ChevronRight} size={18} className="text-muted-foreground" />
      )}
    </Pressable>
  );
}

export function agentActionState({ kind, corePinned, preference, session }: Pick<Props, 'kind' | 'corePinned' | 'preference' | 'session'>) {
  const supported = SUPPORTED_AGENTS.has(kind || '');
  const sessionId = preference?.sessionId?.trim();
  return {
    pin: corePinned !== undefined,
    unread: !!kind && corePinned !== undefined,
    launch: supported,
    restart: supported && !!sessionId,
    sessionValue: sessionId || session?.value.trim() || undefined,
    sessionPath: session?.kind === 'path' && !sessionId,
  };
}

export function AgentActionsContent({
  corePinned, onPinChange, onMarkUnread, label, context, agentName, kind, session,
  preference, busy, onClose, onCopy, onRestart, onEditSpace, onCloseSpace,
}: Props) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const state = agentActionState({ kind, corePinned, preference, session });
  const { sessionValue } = state;
  const pin = state.pin && onPinChange;
  const pinLabel = kind ? t('herd.pinAgent') : t('herd.pinPane');
  const unread = state.unread && onMarkUnread;
  const launch = state.launch && onCopy;
  const restart = state.restart && onRestart;

  return (
    <View>
      <View className="mb-3 flex-row items-center gap-3">
        <View className="min-w-0 flex-1">
          <Text accessibilityRole="header" className="text-[19px] font-bold">{label}</Text>
          <Text className="mt-1 text-sm text-muted-foreground">{context}</Text>
        </View>
        <Button accessibilityLabel={t('common.close')} size="icon" variant="ghost"
          disabled={busy} onPress={hapticPress(onClose)}>
          <Icon as={X} size={18} />
        </Button>
      </View>
      {(pin || unread) && (
        <View className="border-t border-border py-1">
          {pin && (
            <Switch accessibilityLabel={pinLabel} checked={!!corePinned} disabled={busy}
              className="w-full gap-3" onCheckedChange={pin}>
              <Icon as={Pin} size={20} />
              <Text className="flex-1">{pinLabel}</Text>
            </Switch>
          )}
          {unread && <ActionRow icon={Mail} label={t('herd.markUnread')} disabled={busy} onPress={unread} />}
        </View>
      )}
      {(launch || restart) && (
        <View className="border-t border-border py-1">
          {launch && <ActionRow icon={Plus} label={t('herd.newAgentInFolder', { agent: agentName })} disabled={busy} onPress={launch} />}
          {restart && <ActionRow icon={RotateCcw} label={t('herd.restartAgent')} disabled={busy} onPress={restart} />}
        </View>
      )}
      {(onEditSpace || onCloseSpace || sessionValue) && (
        <View className="border-t border-border py-1">
          {onEditSpace && <ActionRow icon={Pencil} label={t('herd.editSpace')} disabled={busy} onPress={onEditSpace} next />}
          {onCloseSpace && <ActionRow icon={Trash} label={t('herd.closeSpace')} disabled={busy} onPress={onCloseSpace} destructive />}
          {sessionValue && (
            <ActionRow icon={Info} label={t('herd.sessionDetails')} disabled={busy}
              onPress={() => setExpanded(value => !value)} expanded={expanded} />
          )}
          {sessionValue && expanded && (
            <View className="flex-row items-center gap-3 pb-2 pl-8">
              <View className="min-w-0 flex-1">
                <Text className="text-xs font-medium text-muted-foreground">
                  {t(state.sessionPath ? 'herd.sessionPath' : 'herd.sessionId')}
                </Text>
                <Text className="mt-1 font-mono text-sm" selectable>{sessionValue}</Text>
              </View>
              <Button accessibilityLabel={t('herd.copySession')} size="icon" variant="ghost"
                disabled={busy} onPress={() => copyTextWithHaptic(sessionValue)}>
                <Icon as={Copy} size={18} />
              </Button>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
