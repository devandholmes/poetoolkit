import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { decodeRoute, matchingCards } from '../dist/route-kit/route-sdk.mjs';

const kit = resolve('dist/route-kit');
const cwd = await mkdtemp(join(tmpdir(), 'route-kit-'));
function run(script, status, ...args) {
  const result = spawnSync(process.execPath, [join(kit, script), ...args], { cwd, encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, status, result.stderr);
  return result.stdout;
}
try {
  run('create-poe-addon.mjs', 0, 'demo-route');
  run('create-poe-addon.mjs', 1, 'demo-route');
  run('create-poe-addon.mjs', 1, '../invalid');
  run('validate-route.mjs', 0, 'demo-route.json', ...['essentials', 'fast', 'navigator'].map(id => join(kit, id + '.json')));
  run('validate-route.mjs', 1, join(kit, 'route.schema.json'));
  run('validate-route.mjs', 2);
  const route = decodeRoute(await readFile(join(kit, 'navigator.json')));
  assert.equal(matchingCards(route, 'Clearfell Encampment')[0].id, 'camp');
  assert.equal(matchingCards(route, 'Other').length, 0);
  const replay = JSON.parse(run('replay.mjs', 0));
  assert.equal(replay.deaths, 1);
  assert.equal(replay.completed, 1);
  assert.equal(replay.totalMs, 60000);
  console.log('Portable generator, validator, matching and replay checks passed.');
} finally {
  await rm(cwd, { recursive: true, force: true });
}
