import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const bakedDir = fileURLToPath(new URL('../vehicles/baked/', import.meta.url));
const requiredBaked = ['daf-xf.glb.gz', 'delivery-truck.bin.gz', 'zedone.glb.gz'];
for (const file of requiredBaked) {
  if (!existsSync(join(bakedDir, file))) {
    throw new Error(`Missing pre-baked commercial vehicle asset: ${file}`);
  }
}
console.log('Verified pre-baked native commercial vehicle assets:', requiredBaked.join(', '));
