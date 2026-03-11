import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Loro Piana-inspired luxury palette
        ivory:    '#FDFBF7',   // primary background — warm white
        sand:     '#EDE8DF',   // secondary background
        cream:    '#F5F0E8',   // card background
        parchment:'#E8DFD0',   // hover states
        warmgray: '#9B8E82',   // secondary text
        charcoal: '#1A1A18',   // primary text
        deep:     '#2C2C2A',   // dark elements
        gold:     '#C4A882',   // accent / highlight
        goldDark: '#A8906A',   // accent hover
        border:   '#DDD8CF',   // dividers
        // Status colors
        olive:    '#6B7C5C',   // success
        rust:     '#9B4B3A',   // error
        amber:    '#C4843A',   // warning
        slate:    '#5C6B7C',   // info
      },
      fontFamily: {
        display: ['var(--font-cormorant)', 'Cormorant Garamond', 'Georgia', 'serif'],
        sans:    ['var(--font-inter)', 'Inter', 'Helvetica', 'sans-serif'],
      },
      fontSize: {
        '7xl': ['4.5rem',   { lineHeight: '1.05' }],
        '8xl': ['6rem',     { lineHeight: '1' }],
        '9xl': ['8rem',     { lineHeight: '0.95' }],
      },
      letterSpacing: {
        widest: '0.25em',
        wider:  '0.15em',
      },
      maxWidth: {
        container: '1280px',
      },
      animation: {
        fadeIn:    'fadeIn 0.9s ease-out forwards',
        slideUp:   'slideUp 0.9s ease-out forwards',
        slideLeft: 'slideLeft 0.7s ease-out forwards',
        pulse:     'pulse 3s ease-in-out infinite',
        scroll:    'scrollLeft 40s linear infinite',
      },
      keyframes: {
        fadeIn:    { '0%': { opacity: '0' },               '100%': { opacity: '1' } },
        slideUp:   { '0%': { opacity: '0', transform: 'translateY(24px)' }, '100%': { opacity: '1', transform: 'translateY(0)' } },
        slideLeft: { '0%': { opacity: '0', transform: 'translateX(24px)' }, '100%': { opacity: '1', transform: 'translateX(0)' } },
        scrollLeft:{ '0%': { transform: 'translateX(0)' }, '100%': { transform: 'translateX(-50%)' } },
      },
    },
  },
  plugins: [],
}
export default config
