import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronBin = require('electron');

// Exercise the built renderer and isolated smoke path even from a development shell.
const env = { ...process.env, POETOOLKIT_SMOKE_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_RENDERER_URL;
delete env.POETOOLKIT_CAPTURE_DIR;

const result = spawnSync(electronBin, ['apps/desktop/out/main/index.js'], {
  env,
  encoding: 'utf8',
  timeout: 25_000,
});

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);

function describeExit(run) {
  if (run.error) return run.error.message;
  if (run.signal) return run.signal;
  return 'exit ' + run.status + ' (0x' + (run.status >>> 0).toString(16).padStart(8, '0') + ')';
}

if (result.status !== 0 || !/"smokeTest"\s*:\s*"PASS"/.test(result.stdout ?? '')) {
  console.error('Electron smoke test failed without a passing report:', describeExit(result));
  const version = spawnSync(electronBin, ['--version'], { env, encoding: 'utf8', timeout: 10_000 });
  if (version.status !== 0) {
    console.error('Electron also failed without loading PoEToolkit (--version):', describeExit(version));
    if (version.stderr) process.stderr.write(version.stderr);
  }
  process.exit(1);
}
