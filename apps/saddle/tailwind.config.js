const { hairlineWidth } = require('nativewind/theme');
const terminalPalettes = require('./src/lib/terminalPalettes.json');

const terminalRoles = Object.keys(terminalPalettes.dark).filter(role => role !== 'ansi');

function terminalVariables(palette) {
  return Object.fromEntries(terminalRoles.map(role => {
    const rgb = palette[role].slice(1).match(/../g).map(byte => parseInt(byte, 16));
    return [`--terminal-${role}`, rgb.join(' ')];
  }));
}

function terminalTheme({ addBase, addUtilities }) {
  // Unscoped log and media previews retain their dark surfaces.
  const dark = terminalVariables(terminalPalettes.dark);
  addBase({ ':root': dark });
  addUtilities({ '.terminal-light': terminalVariables(terminalPalettes.light), '.terminal-dark': dark });
}

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./App.tsx', './src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        success: 'hsl(var(--success))',
        warning: 'hsl(var(--warning))',
        settings: {
          notifications: '#DE352D',
          terminal: '#39393D',
          security: '#146BD3',
          appearance: '#7851C9',
          agents: '#087F6F',
          developer: '#5F6873',
        },
        terminal: Object.fromEntries(terminalRoles.map(role => [
          role, `rgb(var(--terminal-${role}) / <alpha-value>)`,
        ])),
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 4px)',
        sm: 'calc(var(--radius) - 8px)',
      },
      borderWidth: {
        hairline: hairlineWidth(),
      },
    },
  },
  future: {
    hoverOnlyWhenSupported: true,
  },
  plugins: [
    require('tailwindcss-animate'),
    terminalTheme,
    ...(process.env.NATIVEWIND_OS === 'ios' ? [iosTheme] : []),
  ],
};

// Emit after the base layer so the iOS roles override global.css only in iOS bundles.
function iosTheme({ addComponents }) {
  addComponents({
    ':root': {
      '--background': '240 24% 96%',
      '--foreground': '0 0% 0%',
      '--card': '0 0% 100%',
      '--card-foreground': '0 0% 0%',
      '--popover-foreground': '0 0% 0%',
      '--primary': '212 100% 41%',
      '--secondary': '240 6% 90%',
      '--secondary-foreground': '212 100% 41%',
      '--muted': '240 6% 91%',
      '--muted-foreground': '240 4% 36%',
      '--accent': '240 6% 90%',
      '--accent-foreground': '0 0% 0%',
      '--destructive': '3 80% 45%',
      '--border': '240 3% 80%',
      '--input': '240 3% 80%',
      '--ring': '212 100% 41%',
      '--success': '141 85% 25%',
    },
    '.dark:root': {
      '--background': '0 0% 0%',
      '--foreground': '0 0% 100%',
      '--card': '240 3% 11%',
      '--card-foreground': '0 0% 100%',
      '--popover': '240 3% 11%',
      '--popover-foreground': '0 0% 100%',
      '--primary': '211 100% 65%',
      '--primary-foreground': '0 0% 0%',
      '--secondary': '240 2% 20%',
      '--secondary-foreground': '211 100% 65%',
      '--muted': '240 2% 18%',
      '--muted-foreground': '240 4% 70%',
      '--accent': '240 2% 20%',
      '--accent-foreground': '0 0% 100%',
      '--destructive': '3 100% 70%',
      '--destructive-foreground': '0 0% 0%',
      '--border': '240 2% 25%',
      '--input': '240 2% 25%',
      '--ring': '211 100% 65%',
      '--success': '142 71% 58%',
    },
  });
}
