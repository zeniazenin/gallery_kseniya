import { mkdir, cp, copyFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

// Only the runtime assets belong in the public bundle; source originals stay local.
const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');
await mkdir(dist, { recursive: true });
await copyFile(resolve(root, 'index.html'), resolve(dist, 'index.html'));
for (const dir of ['js', 'css', 'Paintings', 'vendor']) {
  await cp(resolve(root, dir), resolve(dist, dir), { recursive: true });
}
await mkdir(resolve(dist, 'rooms'), { recursive: true });
for (const name of await readdir(resolve(root, 'rooms'))) {
  if (/^room\d+\.(spz|jpg)$/.test(name)) await copyFile(resolve(root, 'rooms', name), resolve(dist, 'rooms', name));
}
console.log('Static gallery prepared in dist/');
