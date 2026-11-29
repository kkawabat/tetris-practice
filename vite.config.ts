import { defineConfig } from 'vite';

export default defineConfig({
  // Served from a sub-path (games.kankawabata.com/tetris-practice/), so keep
  // every asset URL relative.
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: {
        index: 'index.html',
        finesse: 'finesse.html',
        spins: 'spins.html',
        replay: 'replay.html',
      },
    },
  },
  server: { port: 3000 },
});
