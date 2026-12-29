/** Group connected survey triangles so a facade has one floor datum and material. */
export function surveyBuildings(points, terrain, grades) {
  const faces = points.length / 9;
  const parent = new Uint32Array(faces);
  for (let i = 0; i < faces; i++) parent[i] = i;
  // Keep a short chain of unique heights at each horizontal location.
  // The bucket key is only a lookup aid. Check all three original values
  // before welding so even very close balcony and roof edges stay distinct.
  const columns = new Map();
  const next = new Int32Array(points.length / 3);
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  for (let i = 0; i < points.length; i += 3) {
    const face = Math.floor(i / 9);
    const x = points[i], y = points[i + 1], z = points[i + 2];
    const key = Math.floor(x * 32) * 4194304 + Math.floor(z * 32);
    const first = columns.get(key) ?? -1;
    let adjacent = -1, ground;
    for (let k = first; k >= 0; k = next[k / 3]) {
      if (points[k] !== x || points[k + 2] !== z) continue;
      ground = grades[k / 3];
      if (points[k + 1] === y) { adjacent = Math.floor(k / 9); break; }
    }
    grades[i / 3] = ground ?? terrain.getHeight(x, z);
    if (adjacent < 0) {
      next[i / 3] = first;
      columns.set(key, i);
    } else parent[root(face)] = root(adjacent);
  }
  const groups = [];
  for (let face = 0; face < faces; face++) {
    const id = parent[face] = root(face);
    const g = groups[id] ??= {base: Infinity, top: -Infinity, west: Infinity, north: Infinity, roadOnly: true};
    for (let j = face * 9; j < face * 9 + 9; j += 3) {
      const x = points[j], y = points[j + 1], z = points[j + 2];
      g.base = Math.min(g.base, grades[j / 3]);
      g.top = Math.max(g.top, y);
      g.west = Math.min(g.west, x);
      g.north = Math.min(g.north, z);
      if(g.roadOnly){
        const k=terrain.getCell(x,z,true);
        if(k!==2&&k!==7)g.roadOnly=false;
      }
      if(!g.blocksStreet&&Math.abs(y-grades[j/3])<1.1&&terrain.getCell(x,z,true)===2){
        // A foundation well inside an uninterrupted carriageway. Reject the
        // connected parcel together, preserving overhanging upper floors.
        g.blocksStreet=[[1.15,0],[-1.15,0],[0,1.15],[0,-1.15]].every(([dx,dz])=>terrain.getCell(x+dx,z+dz,true)===2);
      }
    }
    const i = face * 9;
    if (g.roadOnly && ![2,7].includes(terrain.getCell((points[i]+points[i+3]+points[i+6])/3,
      (points[i+2]+points[i+5]+points[i+8])/3,true))) g.roadOnly = false;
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
  const parcels = [];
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
    // A single quad per uninterrupted edge keeps the exact raster outline
    // (including courtyards) without thousands of one-metre wall seams.
    function exposed(i,side){
      if(!mask[i])return false;
      if(side===-1&&i%width===0||side===1&&i%width===width-1)return true;
      return !mask[i+side];
    }
    for (let j = 0; j < count; j++) {
      const i = queue[j], u = i%width, x = originX+u, z = originZ+Math.floor(i/width);
      if (!u || !mask[i-1]) {
        let span = 1;
        while (u+span < width && mask[i+span]) span++;
        output.push(x,roof,z, x,roof,z+1, x+span,roof,z+1, x,roof,z, x+span,roof,z+1, x+span,roof,z);
      }
      for(const side of [-1,1]){
        if(exposed(i,side)&&!exposed(i-width,side)){
          let span=1;
          while(exposed(i+span*width,side))span++;
          if(side<0)wall(x,z,x,z+span);
          else wall(x+1,z+span,x+1,z);
        }
        if(exposed(i,side*width)&&(!u||!exposed(i-1,side*width))){
          let span=1;
          while(u+span<width&&exposed(i+span,side*width))span++;
          if(side<0)wall(x+span,z,x,z);
          else wall(x,z+1,x+span,z+1);
        }
      }
    }
    const hash=Math.sin((originX+first%width)*.831+(originZ+Math.floor(first/width))*.297)*43758.5453;
    parcels.push({end:output.length,base:minGrade,top:roof,style:hash-Math.floor(hash)});
  }
  return parcels;
}
