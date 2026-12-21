import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';
import { z } from 'zod';
import { RouteSchema } from '../packages/core/dist/index.js';

// Ship the actual decoder so authors never have to install this workspace.
const outDir = 'dist/route-kit';
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir,
    target: 'node22',
    lib: { entry: 'scripts/validate-route.mjs', formats: ['es'], fileName: () => 'validate-route.mjs' },
    rollupOptions: { external: ['node:fs/promises'] },
  },
});
const sdk = await build({
  configFile: false, publicDir: false,
  build: {
    outDir, emptyOutDir: false, target: 'es2022',
    lib: { entry: 'scripts/route-sdk.mjs', name: 'Toolkit', formats: ['es', 'iife'],
      fileName: format => format === 'es' ? 'route-sdk.mjs' : 'studio.js' },
    write: false,
  },
});
const chunks = [sdk].flat().flatMap(result => result.output);
const code = name => chunks.find(chunk => chunk.fileName === name).code;
await writeFile(outDir + '/route-sdk.mjs', code('route-sdk.mjs'));
const html = await readFile('scripts/route-preview.html', 'utf8');
const examples = ['navigator.json', 'essentials.json', 'fast.json'];
const samples = await Promise.all(examples.map(async name => JSON.parse(await readFile('examples/routes/' + name, 'utf8'))));
const safe = source => source.replaceAll('<', '\\u003c');
await writeFile(outDir + '/preview.html', html
  .replace('/* SDK */', () => code('studio.js').replace(/<\/script/gi, '<\\/script'))
  .replace('/* EXAMPLE */', () => safe(JSON.stringify(samples))));
for (const file of ['route-sdk.d.mts', 'create-poe-addon.mjs', 'replay.mjs']) {
  await copyFile('scripts/' + file, outDir + '/' + file);
}
const types = await readFile('packages/core/dist/addons/session.d.ts', 'utf8');
await writeFile(outDir + '/session.d.mts', types.split('//# sourceMappingURL')[0]);
const schema = z.toJSONSchema(RouteSchema, { io: 'input' });
await writeFile(outDir + '/route.schema.json', JSON.stringify(schema, null, 2) + '\n');
for (const file of examples) {
  await copyFile('examples/routes/' + file, outDir + '/' + file);
}
await copyFile('docs/guide/community-addons.md', outDir + '/README.md');
