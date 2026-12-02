module.exports = {
  content: ['./master/index.html', './master/master.js'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: '#1a1a1a',
        panel: '#222222',
        raised: '#262626',
        line: '#2a2a2a',
        'line-strong': '#333333',
        'line-soft': '#3a3a3a',
        accent: '#e8822a',
        'accent-bright': '#f0913c',
        body: '#9ca3af',
        faint: '#666666',
        ok: '#4ade80',
        warn: '#fbbf24',
        bad: '#f87171',
      },
      fontFamily: {
        sans: ['Inter Variable', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        brand: ['Cinzel Variable', 'Cinzel', 'serif'],
      },
      borderRadius: { xl: '0.75rem' },
    },
  },
  plugins: [],
};
