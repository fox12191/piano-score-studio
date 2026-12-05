import { cp, mkdir } from 'node:fs/promises';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'offline-assets',
    async closeBundle() {
      await mkdir('dist/assets', { recursive: true });
      await Promise.all([
        cp('node_modules/pdfjs-dist/standard_fonts', 'dist/assets/pdf-fonts', { recursive: true }),
        cp('node_modules/pdfjs-dist/cmaps', 'dist/assets/pdf-cmaps', { recursive: true }),
        cp('node_modules/@spotify/basic-pitch/model', 'dist/assets/basic-pitch', { recursive: true }),
      ]);
    },
  }],
});
