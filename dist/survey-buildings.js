/** Group connected survey triangles so a facade has one floor datum and material. */
export function surveyBuildings(points, terrain, grades) {
  const faces = points.length / 9;
  const parent = Uint32Array.from({length: faces}, (_, i) => i);
  const vertices = new Map();
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  for (let i = 0; i < points.length; i += 3) {
    const face = Math.floor(i / 9);
    const key = points[i] + '/' + points[i + 1] + '/' + points[i + 2];
    const adjacent = vertices.get(key);
    if (adjacent === undefined) vertices.set(key, face);
    else parent[root(face)] = root(adjacent);
  }
  const groups = [];
  for (let face = 0; face < faces; face++) {
    const id = parent[face] = root(face);
    const g = groups[id] ??= {base: Infinity, top: -Infinity, west: Infinity, north: Infinity, roadOnly: true};
    for (let j = face * 9; j < face * 9 + 9; j += 3) {
      const x = points[j], y = points[j + 1], z = points[j + 2];
      const ground = terrain.getHeight(x, z);
      grades[j / 3] = ground;
      g.base = Math.min(g.base, ground);
      g.top = Math.max(g.top, y);
      g.west = Math.min(g.west, x);
      g.north = Math.min(g.north, z);
      if (g.roadOnly && terrain.getCell(x, z, true) !== 2) g.roadOnly = false;
    }
    const i = face * 9;
    if (g.roadOnly && terrain.getCell((points[i]+points[i+3]+points[i+6])/3,
      (points[i+2]+points[i+5]+points[i+8])/3,true) !== 2) g.roadOnly = false;
  }
  for (const g of groups) if (g) {
    const hash = Math.sin(g.west * .831 + g.north * .297) * 43758.5453;
    g.style = hash - Math.floor(hash);
  }
  return face => groups[parent[face]];
}
/** Extrude connected raster parcels. A parcel shares one roof across its scan lines. */
export function extrudeParcels(mask, width, originX, originZ, terrain, output) {
  const visited = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  for (let first = 0; first < mask.length; first++) {
    if (!mask[first] || visited[first]) continue;
    queue[0] = first;
    visited[first] = 1;
    let count = 1, minGrade = Infinity, maxGrade = -Infinity;
    for (let head = 0; head < count; head++) {
      const i = queue[head], u = i % width, v = Math.floor(i / width);
      const grade = terrain.getHeight(originX + u + .5, originZ + v + .5);
      minGrade = Math.min(minGrade, grade);
      maxGrade = Math.max(maxGrade, grade);
      for (const j of [u ? i-1 : -1, u+1 < width ? i+1 : -1, i-width, i+width]) {
        if (mask[j] && !visited[j]) { visited[j] = 1; queue[count++] = j; }
      }
    }
    const middle = queue[Math.floor(count/2)];
    const height = terrain.obstacleHeight(originX + middle%width + .5, originZ + Math.floor(middle/width) + .5);
    // A coarse height sample can belong to the skyscraper next door.
    const roof = maxGrade + Math.min(Math.max(3, height), Math.max(4, Math.sqrt(count)*3), 180);
    const base = minGrade - .5;
    function wall(x,z,X,Z) {
      output.push(x,base,z, X,base,Z, X,roof,Z, x,base,z, X,roof,Z, x,roof,z);
    }
    for (let j = 0; j < count; j++) {
      const i = queue[j], u = i%width, x = originX+u, z = originZ+Math.floor(i/width);
      if (!u || !mask[i-1]) {
        let span = 1;
        while (u+span < width && mask[i+span]) span++;
        output.push(x,roof,z, x,roof,z+1, x+span,roof,z+1, x,roof,z, x+span,roof,z+1, x+span,roof,z);
        wall(x,z,x,z+1);
      }
      if (u+1 === width || !mask[i+1]) wall(x+1,z+1,x+1,z);
      if (!mask[i-width]) wall(x+1,z,x,z);
      if (!mask[i+width]) wall(x,z+1,x+1,z+1);
    }
  }
}
