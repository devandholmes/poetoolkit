import { open } from 'node:fs/promises';
import { decodeRoute, ROUTE_LIMIT } from '../packages/core/dist/addons/routes.js';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: node validate-route.mjs <route.json> [...]');
  process.exitCode = 2;
}
for (const [index, file] of files.entries()) {
  try {
    const handle = await open(file, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > ROUTE_LIMIT) throw Error();
      const buffer = Buffer.alloc(stat.size + 1);
      let count = 0;
      while (count < buffer.length) {
        const { bytesRead } = await handle.read(buffer, count, buffer.length - count, count);
        if (!bytesRead) break;
        count += bytesRead;
      }
      if (count !== stat.size) throw Error();
      const route = decodeRoute(buffer.subarray(0, count));
      console.log('OK', index + 1, route.id, route.version, route.cards.length, 'cards');
    } finally {
      await handle.close();
    }
  } catch {
    process.exitCode = 1;
    console.error('Invalid route at argument', index + 1, '- check size, UTF-8, IDs, version, permissions and fields.');
  }
}
