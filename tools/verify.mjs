import {existsSync} from 'node:fs';
import {readdir, readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const required = [
  'main.py',
  'requirements-native.txt',
  'engine/gpu_pipeline.py',
  'engine/physics_bvh.py',
  'engine/math3d.py',
  'engine/mesh.py',
  'engine/paths.py',
  'engine/preferences.py',
  'vehicles/models.py',
  'vehicles/physics_runtime.py',
  'vehicles/audio.py',
  'vehicles/native-course.js',
  'world/data_streamer.py',
  'world/mesher_cities.py',
  'world/vegetation_signs.py',
  'world/traffic.py',
  'world/japan.py',
  'net/multiplayer_mqtt.py',
  'net/payments_stripe.py',
  'dist/data.js',
  'dist/fleet.js',
  'dist/physics.js',
  'dist/flight.js',
  'dist/tuning.js',
  'dist/collisions.js',
  'dist/economy.js',
  'dist/autoland.js',
  'dist/camera-rig.js',
  'site/index.html',
  'tools/build-native.ps1',
  '.github/workflows/native-gt-release.yml',
];

for (const rel of required) {
  await readFile(join(root, rel), 'utf8');
}

const shaders = [
  'auto_exposure.wgsl', 'bloom.wgsl', 'clouds.wgsl', 'color_grade.wgsl',
  'fft_ocean.wgsl', 'god_rays.wgsl', 'grass_cull.wgsl', 'grass_render.wgsl',
  'radiance_cascades.wgsl', 'sky_sol62.wgsl', 'surface_pbr.wgsl', 'taa.wgsl',
  'wake_sim.wgsl', 'water_surface.wgsl',
];
for (const s of shaders) {
  if (!existsSync(join(root, 'shaders', s))) {
    throw new Error(`Missing WGSL shader: shaders/${s}`);
  }
}

async function collectByExt(dir, exts) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__pycache__' || entry.name === 'node_modules') continue;
      results.push(...await collectByExt(full, exts));
    } else if (exts.some(ext => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

// 1. Validate preserved JS physics/catalog modules & tools (and verify zero Three.js)
const jsFiles = [
  ...await collectByExt(join(root, 'dist'), ['.js']),
  join(root, 'vehicles/native-course.js'),
  join(root, 'tools/serve.mjs'),
  join(root, 'tools/rooms.mjs'),
];
for (const file of jsFiles) {
  const content = await readFile(file, 'utf8');
  if (/\bthree\.module\.js\b|\bGLTFLoader\b/.test(content)) {
    throw new Error(`Forbidden Three.js reference found in ${file}`);
  }
  const check = spawnSync(process.execPath, ['--check', file], {stdio: 'inherit'});
  if (check.status !== 0) process.exit(check.status ?? 1);
}

// 2. Compile-check every Python module
const pyFiles = [
  join(root, 'main.py'),
  ...await collectByExt(join(root, 'engine'), ['.py']),
  ...await collectByExt(join(root, 'vehicles'), ['.py']),
  ...await collectByExt(join(root, 'world'), ['.py']),
  ...await collectByExt(join(root, 'net'), ['.py']),
];
const pyCheck = spawnSync('python3', ['-m', 'py_compile', ...pyFiles], {stdio: 'inherit'});
if (pyCheck.status !== 0) process.exit(pyCheck.status ?? 1);

console.log(`Verified ${pyFiles.length} Python modules, ${shaders.length} WGSL shaders, and ${jsFiles.length} JS modules cleanly (zero Three.js).`);
