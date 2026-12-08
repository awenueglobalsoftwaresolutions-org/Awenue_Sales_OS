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
          50: '#F1F9F1',
          100: '#E2F4E1',
          200: '#C2EDC0',
          300: '#98D495',
          400: '#6BAA6F',
          500: '#3F7A44',
          600: '#1B2E1E',
          700: '#15251A',
          800: '#101D13',
          900: '#0B100B',
        },
        ink: {
          900: '#0B100B',
          800: '#232736',
          700: '#3b4050',
          600: '#52586d',
          500: '#6b7185',
          400: '#9499ad',
          300: '#c9ccd6',
          200: '#dfe2ea',
          100: '#eceef3',
          50: '#F6F8F6',
        },
        awenue: {
          green: '#3F7A44',
          'green-deep': '#1B2E1E',
          navy: '#0B100B',
          mint: '#E2F4E1',
          gray: '#647084',
          border: '#E4E9EF',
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
