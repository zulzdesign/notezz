import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative paths, so the built site works from any folder (e.g. GitHub Pages' /<repo>/).
  base: './',
  plugins: [react()],
});
