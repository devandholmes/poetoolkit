import path from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@poetoolkit/core', '@poetoolkit/native-os', 'rainsi-lua'],
      }),
    ],
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, 'src/main/index.ts'),
          'pob-worker': path.resolve(__dirname, 'src/main/pob/pob-worker.ts'),
        },
        external: ['electron-overlay-window', 'uiohook-napi'],
      },
    },
  },
  preload: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@poetoolkit/core', '@poetoolkit/native-os'],
      }),
    ],
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': path.resolve(__dirname, 'src/renderer/src'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
