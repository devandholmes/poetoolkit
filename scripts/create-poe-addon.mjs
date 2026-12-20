import { writeFile, readFile } from 'node:fs/promises';
import { decodeRoute } from './route-sdk.mjs';

const [id, ...extra] = process.argv.slice(2);
try {
  if (!id || extra.length || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(id) ||
    /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id)) throw Error();
  const route = decodeRoute(await readFile(new URL('./essentials.json', import.meta.url)));
  route.id = id;
  route.name = id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ').trim();
  const content = JSON.stringify(route, null, 2) + '\n';
  decodeRoute(Buffer.from(content));
  await writeFile(id + '.json', content, { flag: 'wx' });
  console.log('Created', id + '.json', '- open preview.html and choose this file.');
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'File already exists. Nothing changed.' :
    'Could not create route. Use a new lowercase ID and a writable folder.');
  process.exitCode = 1;
}
