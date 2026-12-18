import {readdir, readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const required = [
  'dist/index.html',
  'dist/launcher.css',
  'dist/app.js',
  'dist/data.js',
  'dist/fleet.js',
  'dist/physics.js',
  'dist/flight.js',
  'dist/boats.js',
  'dist/sim.js',
  'dist/worldStreamer.js',
  'dist/traffic.js',
  'dist/live-atlas.js',
  'dist/audio.js',
  'dist/multiplayer.js',
  'tools/serve.mjs',
  'tools/rooms.mjs',
];

async function collectJs(dir) {
  const results = [];
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...await collectJs(full));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
      results.push(full);
    }
  }
  return results;
}

for (const rel of required) {
  await readFile(join(root, rel), 'utf8');
}

const files = [
  ...await collectJs(join(root, 'dist')),
  join(root, 'tools/serve.mjs'),
  join(root, 'tools/rooms.mjs'),
];

for (const file of files) {
  const check = spawnSync(process.execPath, ['--check', file], {stdio: 'inherit'});
  if (check.status !== 0) {
    process.exit(check.status ?? 1);
  }
}

console.log(`Verified ${files.length} JS/ESM modules cleanly.`);
