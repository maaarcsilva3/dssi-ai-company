import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://ds-solutionsinc.com',
  vite: {
    plugins: [tailwindcss()],
  },
});
