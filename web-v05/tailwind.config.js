/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#f5f5f7',
        surface: '#ffffff',
        ink: '#1d1d1f',
        sub: '#6e6e73',
        faint: '#86868b',
        line: '#d2d2d7',
        hairline: '#e8e8ed',
        brand: '#1d1d1f',
        action: '#0071e3',
        actionHover: '#0077ed',
        actionSoft: '#e8f2fd',
        ok: '#1a7f37',
        warn: '#b3261e',
        caution: '#9a6700',
        undecided: '#6e6e73',
        surface2: '#fbfbfd',
        deep: '#0b1220',
        deepBar: '#131c2b',
        deepLine: '#243044',
      },
      fontFamily: {
        sans: [
          '-apple-system', 'BlinkMacSystemFont', 'SF Pro Text', 'SF Pro Display',
          'Inter', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'sans-serif',
        ],
        mono: ['SF Mono', 'JetBrains Mono', 'ui-monospace', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(0,0,0,.04), 0 4px 16px -8px rgba(0,0,0,.08)',
        lift: '0 18px 48px -16px rgba(0,0,0,.24)',
        panel: '0 0 0 1px rgba(0,0,0,.04)',
      },
      borderRadius: {
        xl2: '18px',
      },
    },
  },
  plugins: [],
};
