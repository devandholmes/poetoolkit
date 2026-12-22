import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@poetoolkit/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@poetoolkit/native-os': path.resolve(__dirname, 'packages/native-os/src/index.ts'),
    },
  },
  test: {
    // docs/examples holds the tutorial plugin; testing it keeps the plugin guide honest.
    // Electron Main modules are unit-tested with fakes (apps/desktop/src/main/testing/).
    include: [
      'apps/desktop/demo/**/*.test.js',
      'packages/*/src/**/*.test.ts',
      'docs/examples/**/*.test.ts',
      'apps/desktop/src/main/**/*.test.ts',
      'apps/desktop/src/renderer/src/store/**/*.test.ts',
      'apps/desktop/src/renderer/src/**/*.test.tsx',
    ],
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['packages/core/src/**/*.ts', 'packages/native-os/src/**/*.ts'],
      exclude: [
        '**/*.test.ts',
        '**/index.ts',
        '**/interfaces.ts',
        '**/types/**',
      ],
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 90,
        branches: 85,
      },
    },
  },
});
