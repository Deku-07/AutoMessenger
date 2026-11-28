/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: 'var(--obsidian)',
        well: 'var(--well)',
        hairline: 'var(--hairline)',
        fg: {
          DEFAULT: 'var(--fg)',
          2: 'var(--fg-2)',
          3: 'var(--fg-3)',
        },
        accent: {
          DEFAULT: 'var(--accent)',
          2: 'var(--accent-2)',
          whatsapp: 'var(--whatsapp)',
          instagram: 'var(--instagram)',
          'instagram-2': 'var(--instagram-2)',
          facebook: 'var(--facebook)',
          tiktok: 'var(--tiktok)',
          'tiktok-2': 'var(--tiktok-2)',
          x: 'var(--x)',
        },
      },
      backgroundImage: {
        glass: 'var(--bg-glass)',
      },
      boxShadow: {
        neu: 'var(--shadow-neu)',
        'neu-inset': 'var(--shadow-neu-inset)',
        'neu-btn': 'var(--shadow-neu-btn)',
      },
    },
  },
  plugins: [],
};
