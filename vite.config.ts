import { defineConfig } from 'vite';

export default defineConfig({
  // Served from a sub-path (games.kankawabata.com/tetris-practice/), so keep
  // every asset URL relative.
  base: './',
  // Public address of gamework's signaling server (it only introduces the two
  // browsers). Unset in dev, where the page falls back to localhost.
  define: { __SIGNALING_SERVER_URL__: JSON.stringify(process.env.SIGNALING_SERVER_URL ?? '') },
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
        'chess-tris': 'chess-tris.html',
      },
    },
  },
  server: { port: 3000 },
});
