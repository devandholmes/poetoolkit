import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronBin = require('electron');

const result = spawnSync(electronBin, ['apps/desktop/out/main/index.js'], {
  env: {
    ...process.env,
    POETOOLKIT_SMOKE_TEST: '1',
  },
  encoding: 'utf8',
  timeout: 25_000,
});

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);

if (result.status !== 0) {
  console.error(`Electron smoke test failed with exit code ${result.status}`);
  process.exit(result.status ?? 1);
}
