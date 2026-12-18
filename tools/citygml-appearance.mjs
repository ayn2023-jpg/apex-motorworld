import {existsSync} from 'node:fs';
import {dirname,resolve,sep} from 'node:path';

function triangulate2D(contour) {
  const n = contour.length;
  if (n < 3) return [];
  const idx = Array.from({length: n}, (_, i) => i);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = contour[i], b = contour[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (area < 0) idx.reverse();
  const tris = [];
  let guard = n * n;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const a = contour[idx[(i + idx.length - 1) % idx.length]];
      const b = contour[idx[i]];
      const c = contour[idx[(i + 1) % idx.length]];
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0) continue;
      tris.push([idx[(i + idx.length - 1) % idx.length], idx[i], idx[(i + 1) % idx.length]]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

const nums=text=>text.trim().split(/\s+/).map(Number);
const attr=(tag,name)=>tag.match(new RegExp('(?:^|\\s)'+name+'=["\']([^"\']+)["\']'))?.[1];
const localPath=(file,uri)=>{
  const folder=dirname(file),path=resolve(folder,uri);
  return path.startsWith(folder+sep)&&existsSync(path)?path:null;
};

export function textureIndex(xml,file){
  const textures=new Map();
  for(const parameter of xml.matchAll(/<app:ParameterizedTexture\b[^>]*>([\s\S]*?)<\/app:ParameterizedTexture>/g)){
    const image=parameter[1].match(/<app:imageURI\b[^>]*>\s*([^<]+?)\s*<\/app:imageURI>/)?.[1];
    if(!image)continue;
    const path=localPath(file,image.replaceAll('&amp;','&'));
    if(!path)continue;
    for(const target of parameter[1].matchAll(/<app:target\b([^>]*)>([\s\S]*?)<\/app:target>/g)){
      const id=attr(target[1],'uri')?.replace(/^#/,'');
      const rings=new Map();
      for(const ring of target[2].matchAll(/<app:textureCoordinates\b([^>]*)>([^<]+)<\/app:textureCoordinates>/g)){
        const ringId=attr(ring[1],'ring')?.replace(/^#/,'');
        if(ringId)rings.set(ringId,nums(ring[2]));
      }
      if(id&&rings.size)textures.set(id,{path,rings});
    }
  }
  return textures;
}

export function detailedBuilding(geo,textures,toLocal){
  const surfaceLods=[...geo.matchAll(/<bldg:lod([23])MultiSurface\b[^>]*>([\s\S]*?)<\/bldg:lod[23]MultiSurface>/g)];
  const lod=surfaceLods.some(match=>match[1]==='2')?'2':'3';
  const faces=[];
  for(const surface of surfaceLods.filter(match=>match[1]===lod)){
    for(const polygon of surface[2].matchAll(/<gml:Polygon\b([^>]*)>([\s\S]*?)<\/gml:Polygon>/g)){
      const image=textures.get(attr(polygon[1],'gml:id'));
      const outlines=[],all=[],uvs=[];
      for(const ring of polygon[2].matchAll(/<gml:LinearRing\b([^>]*)>([\s\S]*?)<\/gml:LinearRing>/g)){
        const body=ring[2].match(/<gml:posList\b[^>]*>([^<]+)<\/gml:posList>/)?.[1];
        if(!body)continue;
        const values=nums(body),coordinates=image?.rings.get(attr(ring[1],'gml:id'));
        if(values.length%3||!values.every(Number.isFinite))continue;
        const points=[];
        for(let i=0;i<values.length;i+=3)points.push(toLocal(values.slice(i,i+3)));
        if(points.length>3&&points[0].every((v,i)=>Math.abs(v-points.at(-1)[i])<.0001))points.pop();
        if(points.length<3)continue;
        for(let i=0;i<points.length;i++){
          all.push(points[i]);
          uvs.push(coordinates&&coordinates.length>=points.length*2?[coordinates[i*2],coordinates[i*2+1]]:null);
        }
        outlines.push(points);
      }
      if(!outlines.length)continue;
      const outline=outlines[0],normal=[0,0,0];
      for(let i=0;i<outline.length;i++){
        const a=outline[i],b=outline[(i+1)%outline.length];
        for(let j=0;j<3;j++)normal[j]+=(a[(j+1)%3]-b[(j+1)%3])*(a[(j+2)%3]+b[(j+2)%3]);
      }
      if(Math.hypot(...normal)<.005)continue;
      const drop=normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
      const [u,v]=[0,1,2].filter(i=>i!==drop);
      const projected=outlines[0].map(point=>[point[u],point[v]]);
      const triangles=triangulate2D(projected);
      const textured=!!image&&uvs.every(pair=>pair?.every(Number.isFinite));
      const xyz=[],uv=[];
      for(const triangle of triangles)for(const i of triangle){
        const [x,z,y]=all[i];
        xyz.push(x,y,z);
        if(textured)uv.push(...uvs[i]);
      }
      if(xyz.length)faces.push({xyz,path:textured?image.path:null,uv});
    }
  }
  return faces;
}
