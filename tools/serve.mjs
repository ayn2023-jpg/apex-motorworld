import {createHmac, timingSafeEqual} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile, realpath, stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {handleRooms} from './rooms.mjs';

const rootDir = fileURLToPath(new URL('../site', import.meta.url)).replace(/[\\/]$/, '');
const assetsRootDir = fileURLToPath(new URL('../dist', import.meta.url)).replace(/[\\/]$/, '');
const bakedDir = fileURLToPath(new URL('../vehicles/baked', import.meta.url)).replace(/[\\/]$/, '');
const airportsFile = fileURLToPath(new URL('../world/native-airports.json', import.meta.url));
const japanFile = fileURLToPath(new URL('./japan-regions.json', import.meta.url));
const defaultPack = fileURLToPath(new URL('../asset-pack', import.meta.url));
const pack = await realpath(process.env.APEX_ASSET_PACK || defaultPack).catch(() => null);

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gz': 'application/gzip',
  '.bin': 'application/octet-stream',
};

const host = process.env.APEX_HOST || '0.0.0.0';
const port = Number(process.env.APEX_PORT ?? 3000);

const tileCache = new Map();
const MAX_CACHED_TILES = 160;
const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const TILE_UA = process.env.GT_TILE_USER_AGENT || 'ApexMotorworld/1.6';
const VECTOR_TILEJSON = 'https://tiles.openfreemap.org/planet';
const VECTOR_FALLBACK_TILEJSON = 'https://tiles.versatiles.org/tiles/osm/tiles.json';
const EMPTY_GZIP = Buffer.from('1f8b08000000000002ff03000000000000000000', 'hex');
let vectorTemplatePromise = null;
const ENTITLEMENT_SECRET = process.env.GT_ENTITLEMENT_SECRET || '';
const DEV_UNLOCK_CODE = process.env.DEV_UNLOCK_CODE || '';
const PRODUCT = 'gt11-pro-v1';

async function findAsset(directory, requestPath) {
  const candidate = resolve(directory, '.' + requestPath);
  if (!candidate.startsWith(directory + sep)) return null;
  const file = await realpath(candidate).catch(() => null);
  if (!file?.startsWith(directory + sep)) return null;
  const info = await stat(file).catch(() => null);
  return info?.isFile() ? {file, size: info.size} : null;
}

function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || !size || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start <= end && start < size
    ? {start, end}
    : null;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 4096) throw new Error('Body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function signEntitlement(device, source) {
  const lifetime = source === 'developer' ? 30 * 86400 : 10 * 365 * 86400;
  const payload = Buffer.from(JSON.stringify({
    device,
    scope: PRODUCT,
    expiry: Math.floor(Date.now() / 1000) + lifetime,
  })).toString('base64url');
  const sig = createHmac('sha256', ENTITLEMENT_SECRET).update(payload).digest('base64url');
  return {token: `${payload}.${sig}`};
}

function verifyToken(auth, device) {
  if (ENTITLEMENT_SECRET.length < 32 || !auth.startsWith('Bearer ') || auth.length > 640) return false;
  if (!/^[a-f0-9]{32}$/.test(device)) return false;
  const parts = auth.slice(7).split('.');
  if (parts.length !== 2) return false;
  const [payload, proof] = parts;
  const expected = createHmac('sha256', ENTITLEMENT_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(proof);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const claim = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claim.scope === PRODUCT && claim.device === device && claim.expiry >= Date.now() / 1000;
  } catch {
    return false;
  }
}

function cacheTile(key, value) {
  if (tileCache.size >= MAX_CACHED_TILES) {
    tileCache.delete(tileCache.keys().next().value);
  }
  tileCache.set(key, value);
  return value;
}

async function fetchElevationTile(z, x, y) {
  const key = `elev:${z}:${x}:${y}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${TERRARIUM_URL}/${z}/${x}/${y}.png`, {
      headers: {'User-Agent': TILE_UA},
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 8 || buffer[0] !== 0x89 || buffer[1] !== 0x50) return null;
    return cacheTile(key, buffer);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getVectorTemplate() {
  if (!vectorTemplatePromise) {
    vectorTemplatePromise = (async () => {
      for (const sourceUrl of [VECTOR_TILEJSON, VECTOR_FALLBACK_TILEJSON]) {
        try {
          const response = await fetch(sourceUrl, {
            headers: {'User-Agent': TILE_UA},
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) continue;
          const json = await response.json();
          if (Array.isArray(json?.tiles) && typeof json.tiles[0] === 'string') {
            const raw = json.tiles[0];
            return raw.startsWith('http://') || raw.startsWith('https://')
              ? raw
              : new URL(raw, sourceUrl).href.replace(/%7B/gi, '{').replace(/%7D/gi, '}');
          }
        } catch {
          // Try next vector source
        }
      }
      vectorTemplatePromise = null;
      return null;
    })();
  }
  return vectorTemplatePromise;
}

async function fetchVectorTile(z, x, y) {
  const key = `vec:${z}:${x}:${y}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const template = await getVectorTemplate();
  if (!template) return null;
  const tileUrl = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(tileUrl, {
      headers: {'User-Agent': TILE_UA},
      signal: controller.signal,
    });
    if (response.status === 204 || response.status === 404) {
      return cacheTile(key, {buffer: EMPTY_GZIP, contentType: 'application/gzip'});
    }
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) {
      return cacheTile(key, {buffer: EMPTY_GZIP, contentType: 'application/gzip'});
    }
    const isGzip = buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
    return cacheTile(key, {
      buffer,
      contentType: isGzip ? 'application/gzip' : 'application/vnd.mapbox-vector-tile',
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname);

    if (path === '/api/rooms') {
      await handleRooms(req, res, req.headers.host);
      return;
    }

    if (path === '/api/status' && req.method === 'GET') {
      sendJson(res, 200, {
        world: true,
        multiplayer: false,
        rooms: true,
        checkout: Boolean(ENTITLEMENT_SECRET.length >= 32 && process.env.STRIPE_SECRET_KEY?.startsWith('sk_')),
        spatial: false,
      });
      return;
    }

    if (path === '/api/airports' && req.method === 'GET') {
      const data = await readFile(airportsFile, 'utf8');
      res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600'});
      res.end(data);
      return;
    }

    if (path === '/api/japan-regions' && req.method === 'GET') {
      const data = await readFile(japanFile, 'utf8');
      res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600'});
      res.end(data);
      return;
    }

    const tileMatch = /^\/api\/tiles\/(elevation|vector)\/(\d+)\/(\d+)\/(\d+)$/.exec(path);
    if (tileMatch && req.method === 'GET') {
      const kind = tileMatch[1];
      const z = Number(tileMatch[2]);
      const x = Number(tileMatch[3]);
      const y = Number(tileMatch[4]);
      const limit = 2 ** z;
      const validZoom = kind === 'elevation' ? [8, 10, 14].includes(z) : z === 14;
      if (!validZoom || x < 0 || x >= limit || y < 0 || y >= limit) {
        res.writeHead(404).end();
        return;
      }
      if (kind === 'elevation') {
        const png = await fetchElevationTile(z, x, y);
        if (!png) {
          sendJson(res, 503, {error: 'Elevation tile unavailable'});
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': png.length,
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(png);
        return;
      }
      const vec = await fetchVectorTile(z, x, y);
      if (!vec) {
        sendJson(res, 503, {error: 'Vector tile unavailable'});
        return;
      }
      res.writeHead(200, {
        'Content-Type': vec.contentType,
        'Content-Length': vec.buffer.length,
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(vec.buffer);
      return;
    }

    if (path === '/api/verify-dev-code' && req.method === 'POST') {
      const device = String(req.headers['x-gt-device'] || '');
      if (ENTITLEMENT_SECRET.length < 32 || !/^[0-9]{10}$/.test(DEV_UNLOCK_CODE)) {
        sendJson(res, 404, {error: 'Developer unlock is unavailable.'});
        return;
      }
      if (!/^[a-f0-9]{32}$/.test(device)) {
        sendJson(res, 400, {error: 'A valid game device is required.'});
        return;
      }
      const body = await readJsonBody(req).catch(() => null);
      const a = Buffer.from(String(body?.code || ''));
      const b = Buffer.from(DEV_UNLOCK_CODE);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        sendJson(res, 403, {error: 'Code not accepted.'});
        return;
      }
      sendJson(res, 200, signEntitlement(device, 'developer'));
      return;
    }

    if (path === '/api/entitlement' && req.method === 'GET') {
      const device = String(req.headers['x-gt-device'] || '');
      const auth = String(req.headers.authorization || '');
      if (!verifyToken(auth, device)) {
        sendJson(res, 401, {error: 'Pro entitlement required.'});
        return;
      }
      sendJson(res, 200, {pro: true});
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, {Allow: 'GET, HEAD'}).end();
      return;
    }

    let asset = null;
    if (path.startsWith('/vehicles/baked/')) {
      asset = await findAsset(bakedDir, path.slice('/vehicles/baked'.length));
    } else {
      const requested = path === '/' ? '/index.html' : path;
      const local = pack && requested.startsWith('/assets/') ? await findAsset(pack, requested) : null;
      asset = local ?? await findAsset(rootDir, requested) ?? await findAsset(assetsRootDir, requested);
    }

    if (!asset) {
      res.writeHead(404).end();
      return;
    }

    const {file, size} = asset;
    const range = req.headers.range ? parseRange(req.headers.range, size) : null;
    if (req.headers.range && !range) {
      res.writeHead(416, {'Content-Range': 'bytes */' + size}).end();
      return;
    }
    const headers = {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': range ? range.end - range.start + 1 : size,
      'Cache-Control': 'no-cache',
    };
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file, range ?? undefined).on('error', () => res.destroy()).pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(404).end();
    else res.destroy();
  }
}).listen(port, host, function () {
  console.log(`Apex Motorworld: http://${host}:${this.address().port}`);
  if (pack) console.log('Full-quality assets: ' + pack);
});
