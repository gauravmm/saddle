import { useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, Text, type ScrollViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';

import { dominantAnsiBackground, parseAnsi, resolvedStyle } from '../lib/ansi';
import { useTheme } from '../theme';
import { terminalPalettes } from '../lib/terminalPalette';
import { useAppGlassEnabled } from '../lib/glassContext';
import { renderCjkText } from './CjkText';

interface Props {
  value: string;
}

export function AnsiOutput({ value }: Props) {
  const { t } = useTranslation();
  const appGlassEnabled = useAppGlassEnabled();
  const { colors: appColors, scheme } = useTheme();
  const palette = terminalPalettes[scheme];
  const foreground = appGlassEnabled ? appColors.text : palette.text;
  const scrollView = useRef<ScrollViewInstance | null>(null);
  const segments = useMemo(() => parseAnsi(value, scheme), [value, scheme]);
  const background = useMemo(
    () => appGlassEnabled ? 'transparent' : dominantAnsiBackground(segments, palette.canvas),
    [appGlassEnabled, segments, palette],
  );

  return (
    <ScrollView
      ref={scrollView}
      accessibilityLabel={t('pane.ansiOutput')}
      style={[styles.scroll, { backgroundColor: background }]}
      contentContainerStyle={styles.content}
      onContentSizeChange={() => scrollView.current?.scrollToEnd({ animated: false })}>
      <Text selectable allowFontScaling={false} style={[styles.text, { color: foreground }]}>
        {segments.map((segment, index) => {
          const style = resolvedStyle(segment.style);
          return (
            <Text
              key={`${index}-${segment.text.length}`}
              // ANSI colors are runtime data, so these styles cannot live in StyleSheet.create.
              style={{
                color: style.foreground || foreground,
                backgroundColor: style.background || background,
                fontWeight: style.bold ? '700' : '400',
                fontStyle: style.italic ? 'italic' : 'normal',
                textDecorationLine: style.underline ? 'underline' : 'none',
                opacity: style.dim ? 0.68 : 1,
              }}>
              {renderCjkText(segment.text)}
            </Text>
          );
        })}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'flex-end', padding: 10 },
  text: { fontFamily: 'monospace', fontSize: 9, lineHeight: 13 },
});
