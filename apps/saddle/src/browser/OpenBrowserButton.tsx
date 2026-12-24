import { useRef, useSyncExternalStore } from 'react';
import { Platform, View } from 'react-native';
import Globe2 from 'lucide-react-native/icons/earth';
import { useTranslation } from 'react-i18next';
import { browserRegistry } from './registry';
import { Button } from '../components/ui/button';
import { hapticPress } from '../components/app-ui';
import { cn } from '../lib/utils';
import { terminalPalettes, useTerminalScheme } from '../lib/terminalPalette';

export function OpenBrowserButton({
  runtimeId,
  paneId,
  disabled = false,
}: {
  runtimeId: string;
  paneId?: string;
  disabled?: boolean;
}) {
  useSyncExternalStore(browserRegistry.subscribe, browserRegistry.getSnapshot);
  const { t } = useTranslation();
  const terminalColors = terminalPalettes[useTerminalScheme()];
  const entry = browserRegistry.forPane(runtimeId, paneId);
  const hadBrowser = useRef(false);
  if (!disabled) hadBrowser.current = !!entry;
  if (!entry && !(disabled && hadBrowser.current)) return null;
  return (
    <Button
      accessibilityLabel={t('terminal.openBrowser')}
      disabled={disabled}
      variant="ghost"
      size="content"
      className={cn(
        'rounded-full px-0 py-0 active:bg-terminal-raised dark:active:bg-terminal-raised',
        Platform.OS === 'ios' ? 'w-14' : 'w-11',
      )}
      style={{ height: 44 }}
      onPress={hapticPress(() =>
        entry && !disabled && browserRegistry.open(entry.identity.sessionId),
      )}
    >
      <View className="size-9 items-center justify-center rounded-full bg-terminal-accent/10">
        <Globe2 size={Platform.OS === 'ios' ? 21 : 18} color={terminalColors.accent} />
      </View>
    </Button>
  );
}
