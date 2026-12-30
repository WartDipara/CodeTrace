import { defineConfig } from 'vite';
export default defineConfig({
  root: 'ui',
  base: './',
  publicDir: false,
  build: {
    target: 'es2022',
    outDir: '../build/ui',
    emptyOutDir: true,
    rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom/client'], prism: ['prismjs'] } } },
  },
});
