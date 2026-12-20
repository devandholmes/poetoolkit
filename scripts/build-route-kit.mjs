import { copyFile, writeFile } from 'node:fs/promises';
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
const schema = z.toJSONSchema(RouteSchema, { io: 'input' });
await writeFile(outDir + '/route.schema.json', JSON.stringify(schema, null, 2) + '\n');
for (const file of ['essentials.json', 'fast.json']) {
  await copyFile('examples/routes/' + file, outDir + '/' + file);
}
await copyFile('docs/guide/community-addons.md', outDir + '/README.md');
