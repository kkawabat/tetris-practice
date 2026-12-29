import { defineConfig } from 'vite';

// Address of gamework's signaling server, which only introduces the two browsers.
// Not a secret: every gamework page already ships it, and the server checks
// origins. Used by builds; `npm run dev` talks to one on localhost.
const SIGNALING_SERVER_URL = 'wss://gamework-signaling-7y5p2ljtqa-uw.a.run.app';

export default defineConfig(({ command }) => ({
  // Served from a sub-path (games.kankawabata.com/tetris-practice/), so keep
  // every asset URL relative.
  base: './',
  define: { __SIGNALING_SERVER_URL__: JSON.stringify(process.env.SIGNALING_SERVER_URL || (command === 'build' ? SIGNALING_SERVER_URL : '')) },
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
}));
