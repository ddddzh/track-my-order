/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        mono: [
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      spacing: {
        '4.5': '1.125rem',
        '6.5': '1.625rem',
        '15': '3.75rem',
      },
      opacity: {
        '8': '0.08',
        '12': '0.12',
        '14': '0.14',
        '16': '0.16',
        '18': '0.18',
        '22': '0.22',
        '92': '0.92',
      },
    },
  },
  plugins: [],
};
