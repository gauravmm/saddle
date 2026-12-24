const { hairlineWidth } = require('nativewind/theme');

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
        terminal: {
          canvas: '#1A1B26',
          panel: '#16161E',
          surface: '#24283B',
          raised: '#414868',
          divider: '#292E42',
          text: '#C0CAF5',
          muted: '#A9B1D6',
          subtle: '#545C7E',
          accent: '#7AA2F7',
          ink: '#16161E',
          success: '#9ECE6A',
          warning: '#E0AF68',
          error: '#F7768E',
        },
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
      '--muted-foreground': '240 4% 40%',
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
