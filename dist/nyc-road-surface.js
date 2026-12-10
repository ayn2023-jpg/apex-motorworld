// The mesh and vehicle sample the same triangles, including the diagonal between grid points.
export const roadGridDivisions = 48;

export function triangulatedSurface(sample, interval) {
  return (x,z) => {
    const px=x/interval,pz=z/interval;
    const i=Math.floor(px),j=Math.floor(pz);
    const u=px-i,v=pz-j;
    const left=i*interval,top=j*interval;
    if(u===0&&v===0)return sample(left,top);
    const right=left+interval,bottom=top+interval;
    const b=sample(left,bottom),d=sample(right,top);
    if(u+v<=1)return (1-u-v)*sample(left,top)+v*b+u*d;
    return (1-u)*b+(u+v-1)*sample(right,bottom)+(1-v)*d;
  };
}

// Clip against the terrain triangles. A strip fitted only at its endpoints
// can cut through the road where the slope changes between them.
export function paintOnSurface(strip, interval, heightAt, vertices, indices) {
  const xs = strip.map(point => point[0]);
  const zs = strip.map(point => point[1]);
  const firstX = Math.floor(Math.min(...xs) / interval);
  const lastX = Math.floor(Math.max(...xs) / interval);
  const firstZ = Math.floor(Math.min(...zs) / interval);
  const lastZ = Math.floor(Math.max(...zs) / interval);

  for (let z = firstZ; z <= lastZ; z++) {
    for (let x = firstX; x <= lastX; x++) {
      const left = x * interval, right = left + interval;
      const front = z * interval, back = front + interval;
      const bounds = [
        ([px]) => px - left, ([px]) => right - px,
        ([, pz]) => pz - front, ([, pz]) => back - pz,
      ];
      const square = bounds.reduce(clipPolygon, strip);
      if (square.length < 3) continue;
      const diagonal = left + back;
      for (const sign of [-1, 1]) {
        const face = clipPolygon(square, ([px, pz]) => sign * (px + pz - diagonal));
        if (face.length < 3) continue;
        const base = vertices.length / 3;
        for (const [px, pz] of face) vertices.push(px, heightAt(px, pz) + .021, pz);
        for (let i = 1; i < face.length - 1; i++) {
          const [ax, az] = face[0], [bx, bz] = face[i], [cx, cz] = face[i + 1];
          if (Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) > 1e-8) {
            indices.push(base, base + i, base + i + 1);
          }
        }
      }
    }
  }
}

function clipPolygon(points, distance) {
  if (!points.length) return points;
  const clipped = [];
  let from = points.at(-1), fromDistance = distance(from);
  for (const to of points) {
    const toDistance = distance(to);
    if (fromDistance * toDistance < 0) {
      const ratio = fromDistance / (fromDistance - toDistance);
      clipped.push([from[0] + (to[0] - from[0]) * ratio, from[1] + (to[1] - from[1]) * ratio]);
    }
    if (toDistance >= 0) clipped.push(to);
    from = to;
    fromDistance = toDistance;
  }
  return clipped;
}
