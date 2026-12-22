import { Box3, Frustum, Matrix4, Vector3 } from './vendor/three.module.js';

// Cluster whole features before merging. Each cluster becomes a contiguous
// triangle range in the existing vertex buffer, without copying any vertices.
export function clusterScenery(parts, size) {
  if (parts.length < 32) return null;
  let total = 0;
  for (const part of parts) total += part.attributes.position.count;
  if (total < 30000) return null;

  const cells = new Map();
  for (const part of parts) {
    const p = part.attributes.position;
    if (!p.count) continue;
    const key = Math.floor(p.getX(0) * 16 / size) + 64 * Math.floor(p.getZ(0) * 16 / size);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(part);
  }
  if (cells.size < 4) return null;
  const ordered = [], ranges = [];
  let start = 0;
  for (const cell of cells.values()) {
    let count = 0;
    for (const part of cell) {
      ordered.push(part);
      count += part.attributes.position.count;
    }
    ranges.push({ start, count, bounds: new Box3() });
    start += count;
  }
  return { ordered, ranges };
}

const clip = new Matrix4(), frustum = new Frustum(), point = new Vector3();

export function sceneryDrawRanges(ranges) {
  const starts = new Int32Array(ranges.length), counts = new Int32Array(ranges.length);
  let version = -1;
  return function draw(renderer, camera) {
    const p = this.geometry.attributes.position;
    if (version !== p.version) {
      // Bound every vertex, including features crossing a cell boundary.
      // Streaming can adjust border heights after the initial upload.
      for (const { start, count, bounds } of ranges) {
        bounds.makeEmpty();
        for (let i = start; i < start + count; ++i) {
          bounds.expandByPoint(point.fromBufferAttribute(p, i));
        }
        bounds.expandByScalar(.2);
      }
      version = p.version;
    }
    // Test in tile coordinates for each eye, shadow map and reflection face.
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld);
    frustum.setFromProjectionMatrix(clip);
    let n = 0;
    for (const { start, count, bounds } of ranges) {
      if (!frustum.intersectsBox(bounds)) continue;
      if (n && starts[n - 1] + counts[n - 1] === start) counts[n - 1] += count;
      else { starts[n] = start; counts[n++] = count; }
    }
    if (n === 1) renderer.render(starts[0], counts[0]);
    else if (n) renderer.renderMultiDraw(starts, counts, n);
  };
}
