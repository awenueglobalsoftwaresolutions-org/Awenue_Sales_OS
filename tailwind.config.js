/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Outfit', 'Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#E9F8EF',
          100: '#D1F2DF',
          200: '#A7E6C2',
          300: '#70F3A1',
          400: '#34D399',
          500: '#10A66A',
          600: '#0D7F51',
          700: '#047843',
          800: '#035E34',
          900: '#011130',
        },
        ink: {
          900: '#111827',
          800: '#1F2937',
          700: '#374151',
          600: '#4B5563',
          500: '#667085',
          400: '#98A2B3',
          300: '#D0D5DD',
          200: '#E5EBE7',
          100: '#F1F5F3',
          50: '#F7F9F8',
        },
        awenue: {
          green: '#0D7F51',
          'green-accent': '#10A66A',
          'green-deep': '#047843',
          'green-light': '#E9F8EF',
          navy: '#011130',
          'navy-deep': '#001232',
          mint: '#70F3A1',
          gray: '#667085',
          border: '#E5EBE7',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(20,22,31,.04), 0 2px 6px rgba(20,22,31,.03)',
        'card-hover': '0 6px 20px -4px rgba(20,22,31,.08), 0 2px 6px rgba(20,22,31,.04)',
        pop: '0 12px 32px -8px rgba(20,22,31,.16)',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-up': 'fadeUp 0.25s ease-out both',
      },
    },
  },
  plugins: [],
}
