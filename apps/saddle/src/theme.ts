import { Platform, useColorScheme } from 'react-native';

import type { TerminalSessionStatus } from './terminalSessions';

export const githubLightPalette = {
  canvas: '#FAF9F6',
  canvasInset: '#F4F2ED',
  surfaceContainer: '#EEECE6',
  surfaceRaised: '#E7E4DD',
  border: '#DCD8CF',
  foreground: '#1A1C1E',
  foregroundMuted: '#575B60',
  foregroundSubtle: '#656A6F',
  foregroundDisabled: '#8E9297',
  accent: '#2D3134',
  primaryContainer: '#DCE3E8',
  onPrimaryContainer: '#141C21',
  green: '#146C2E',
  red: '#B3261E',
  redContainer: '#FCECEB',
  blue: '#0B57D0',
  attention: '#956300',
} as const;

export const lightColors = Platform.OS === 'ios' ? {
  canvas: '#F2F2F7',
  sidebar: '#F2F2F7',
  surface: '#FFFFFF',
  surfaceContainer: '#E5E5EA',
  surfaceRaised: '#E5E5EA',
  divider: '#C6C6C8',
  text: '#000000',
  textSecondary: '#5C5C61',
  textTertiary: '#66666B',
  primary: '#0062D1',
  onPrimary: '#FFFFFF',
  primaryContainer: '#D9EAFF',
  onPrimaryContainer: '#004895',
  disabled: '#8E8E93',
  input: '#FFFFFF',
  scrim: '#00000066',
  link: '#0062D1',
  working: '#096F35',
  blocked: '#CD211B',
  blockedContainer: '#FFEDEC',
  done: '#0062D1',
  idle: '#66666B',
  unknown: '#915400',
  warning: '#915400',
  error: '#CD211B',
} as const : {
  canvas: githubLightPalette.canvas,
  sidebar: githubLightPalette.canvasInset,
  surface: githubLightPalette.canvasInset,
  surfaceContainer: githubLightPalette.surfaceContainer,
  surfaceRaised: githubLightPalette.surfaceRaised,
  divider: githubLightPalette.border,
  text: githubLightPalette.foreground,
  textSecondary: githubLightPalette.foregroundMuted,
  textTertiary: githubLightPalette.foregroundSubtle,
  primary: githubLightPalette.accent,
  onPrimary: '#FFFFFF',
  primaryContainer: githubLightPalette.primaryContainer,
  onPrimaryContainer: githubLightPalette.onPrimaryContainer,
  disabled: githubLightPalette.foregroundDisabled,
  input: '#FFFFFF',
  scrim: '#1A1C1E66',
  link: githubLightPalette.blue,
  working: githubLightPalette.green,
  blocked: githubLightPalette.red,
  blockedContainer: githubLightPalette.redContainer,
  done: githubLightPalette.blue,
  idle: githubLightPalette.foregroundSubtle,
  unknown: githubLightPalette.attention,
  warning: githubLightPalette.attention,
  error: githubLightPalette.red,
} as const;

export const tokyoNightPalette = {
  background: '#121315',
  backgroundDark: '#0E0F11',
  backgroundHighlight: '#26292E',
  surface: '#181A1D',
  surfaceContainer: '#1E2024',
  surfaceRaised: '#2F3338',
  foreground: '#E8EAED',
  foregroundDark: '#9BA1A8',
  comment: '#82888F',
  black: '#0B0C0E',
  red: '#F2B8B5',
  redContainer: '#3C1D1B',
  green: '#81C995',
  yellow: '#F6C177',
  blue: '#A8C7FA',
  primary: '#D5DCE2',
  onPrimary: '#14171A',
  primaryContainer: '#2E353B',
  onPrimaryContainer: '#E3EAF0',
  magenta: '#BB9AF7',
  cyan: '#7DCFFF',
  orange: '#FF9E64',
  selection: '#283457',
  brightRed: '#F2B8B5',
  brightGreen: '#81C995',
  brightYellow: '#F6C177',
  brightBlue: '#A8C7FA',
  brightMagenta: '#C7A9FF',
  brightCyan: '#A4DAFF',
} as const;

export const darkColors = Platform.OS === 'ios' ? {
  canvas: '#000000',
  sidebar: '#000000',
  surface: '#1C1C1E',
  surfaceContainer: '#2C2C2E',
  surfaceRaised: '#323235',
  divider: '#404043',
  text: '#FFFFFF',
  textSecondary: '#B0B0B8',
  textTertiary: '#A1A1AA',
  primary: '#4DA3FF',
  onPrimary: '#000000',
  primaryContainer: '#103960',
  onPrimaryContainer: '#BFE2FF',
  disabled: '#62626A',
  input: '#2C2C2E',
  scrim: '#00000099',
  link: '#4DA3FF',
  working: '#43DC7D',
  blocked: '#FF756B',
  blockedContainer: '#3B191A',
  done: '#4DA3FF',
  idle: '#A1A1AA',
  unknown: '#FFB340',
  warning: '#FFB340',
  error: '#FF756B',
} as const : {
  canvas: tokyoNightPalette.background,
  sidebar: tokyoNightPalette.backgroundDark,
  surface: tokyoNightPalette.surface,
  surfaceContainer: tokyoNightPalette.surfaceContainer,
  surfaceRaised: tokyoNightPalette.backgroundHighlight,
  divider: tokyoNightPalette.surfaceRaised,
  text: tokyoNightPalette.foreground,
  textSecondary: tokyoNightPalette.foregroundDark,
  textTertiary: tokyoNightPalette.comment,
  primary: tokyoNightPalette.primary,
  onPrimary: tokyoNightPalette.onPrimary,
  primaryContainer: tokyoNightPalette.primaryContainer,
  onPrimaryContainer: tokyoNightPalette.onPrimaryContainer,
  disabled: tokyoNightPalette.surfaceRaised,
  input: tokyoNightPalette.surfaceContainer,
  scrim: '#00000099',
  link: tokyoNightPalette.blue,
  working: tokyoNightPalette.green,
  blocked: tokyoNightPalette.red,
  blockedContainer: tokyoNightPalette.redContainer,
  done: tokyoNightPalette.blue,
  idle: tokyoNightPalette.comment,
  unknown: tokyoNightPalette.yellow,
  warning: tokyoNightPalette.yellow,
  error: tokyoNightPalette.red,
} as const;

export type ThemeColors = { [Key in keyof typeof lightColors]: string };

export const terminalColors = {
  canvas: tokyoNightPalette.background,
  panel: tokyoNightPalette.backgroundDark,
  panelRaised: tokyoNightPalette.surface,
  line: tokyoNightPalette.backgroundHighlight,
  text: tokyoNightPalette.foreground,
  muted: tokyoNightPalette.foregroundDark,
  accent: tokyoNightPalette.blue,
  warning: tokyoNightPalette.yellow,
  working: darkColors.working,
  blocked: darkColors.blocked,
  done: darkColors.done,
  idle: darkColors.idle,
  unknown: darkColors.unknown,
};

// Compatibility for terminal-only components. Management UI should use useTheme().
export const colors = {
  ink: tokyoNightPalette.backgroundDark,
  panel: terminalColors.panel,
  panelRaised: terminalColors.panelRaised,
  line: terminalColors.line,
  text: terminalColors.text,
  muted: terminalColors.muted,
  acid: terminalColors.accent,
  warning: terminalColors.warning,
  working: terminalColors.working,
  blocked: terminalColors.blocked,
  done: terminalColors.done,
  idle: terminalColors.idle,
  unknown: terminalColors.unknown,
};

export function resolveTheme(scheme: 'light' | 'dark' | 'unspecified' | null | undefined): ThemeColors {
  return scheme === 'light' ? lightColors : darkColors;
}

export function useTheme() {
  const scheme = useColorScheme();
  const isDark = scheme !== 'light';
  return { colors: resolveTheme(scheme), isDark, scheme: isDark ? 'dark' as const : 'light' as const };
}

export function statusColor(status: string, palette: ThemeColors | typeof colors = colors): string {
  const key = status as 'working' | 'blocked' | 'done' | 'idle' | 'unknown';
  return palette[key] || palette.unknown;
}

export function terminalStatusColor(
  status: TerminalSessionStatus,
  palette: ThemeColors | typeof colors = colors,
): string {
  if (status === 'connected') return palette.done;
  if (status === 'connecting') return palette.warning;
  if (status === 'error') return palette.blocked;
  return palette.idle;
}

/** Connected idle tabs show green checks; other agent states keep their status color. */
export function sessionTabStatusColor(
  agentStatus: string,
  terminalStatus?: TerminalSessionStatus,
  palette: ThemeColors | typeof colors = colors,
): string {
  if (!terminalStatus) return palette.idle;
  if (terminalStatus !== 'connected' || agentStatus === 'idle') {
    return terminalStatusColor(terminalStatus, palette);
  }
  return statusColor(agentStatus, palette);
}

export function sessionTabGlassStyle(active: boolean, palette: ThemeColors) {
  return {
    backgroundColor: colorWithAlpha(active ? palette.primary : palette.surface, active ? 'D6' : 'B8'),
    borderColor: colorWithAlpha(active ? palette.onPrimary : palette.text, active ? '47' : '29'),
  };
}

export function appGlassControlStyle(active: boolean, palette: ThemeColors) {
  return {
    backgroundColor: 'transparent',
    borderColor: colorWithAlpha(active ? palette.primary : palette.text, active ? 'D6' : '47'),
  };
}

export function latestButtonStyle(palette: ThemeColors) {
  return {
    backgroundColor: colorWithAlpha(palette.surface, '80'),
    borderColor: colorWithAlpha(palette.primary, '66'),
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 0,
        blurRadius: 8,
        spreadDistance: 0,
        color: colorWithAlpha(palette.primary, '59'),
      },
      {
        offsetX: 0,
        offsetY: 0,
        blurRadius: 20,
        spreadDistance: 2,
        color: colorWithAlpha(palette.primary, '33'),
      },
    ],
  };
}

export function colorWithAlpha(color: string, alpha: string): string {
  return /^#[\da-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

export const radii = {
  sm: 8,
  md: 12,
  lg: 18,
  xl: 24,
  full: 999,
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};
