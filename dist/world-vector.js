import * as T from './vendor/three.module.js';
import Pbf from './vendor/pbf.js';
import {VectorTile,classifyRings} from './vendor/vector-tile.js';
import {mergeGeometries} from './vendor/utils/BufferGeometryUtils.js';
import {fetchTile,sources,tileURL} from './world-sources.js';

async function vectorBlob(source,t,signal){
  const json=JSON.parse(await (await fetchTile(source,signal,-3)).text());
  const tile=json.tiles[0];if(t.z>json.maxzoom)throw Error('Vector zoom exceeds source maximum');
  return fetchTile(new URL(tileURL(tile,t.z,t.x,t.y),source).href,signal,-2);
}
export async function vectors(t,signal){
  let blob;
  try{blob=await vectorBlob(sources.vector,t,signal);}
  catch{signal.throwIfAborted();blob=await vectorBlob(sources.secondary,t,signal);}
  return new VectorTile(new Pbf(new Uint8Array(await blob.arrayBuffer()))).layers;
}
export function buildVectorTile(tile,layers,materials){
  const {size,group,height}=tile,dimension=1024;
  const ctx=new OffscreenCanvas(dimension,dimension).getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='rgb(1,0,0)';ctx.fillRect(0,0,dimension,dimension);
  ctx.scale(dimension/size,dimension/size);
  const water=materials.water.clone();Object.assign(water.uniforms,materials.common);
  water.uniforms.tileSize={value:size};
  tile.waterMaterial=water;
  const batches=new Map(),roads=[],trees=[],fixtures=[],strips=[];
  function batch(material,geo){
    const plain=geo.index?geo.toNonIndexed():geo;if(plain!==geo)geo.dispose();
    if(!batches.has(material))batches.set(material,[]);batches.get(material).push(plain);
  }
  function paint(rings,code,h=0){
    ctx.beginPath();for(const ring of rings){ring.forEach(([x,z],i)=>i?ctx.lineTo(x,z):ctx.moveTo(x,z));ctx.closePath();}
    ctx.fillStyle='rgb('+code+','+Math.min(255,Math.floor(h/3))+','+Math.floor(h%3)*80+')';ctx.fill('evenodd');
  }
  function shape(rings){
    const paths=rings.map(r=>r.map(([x,z])=>new T.Vector2(x,-z)));
    const s=new T.Shape(paths[0]);s.holes=paths.slice(1).map(p=>new T.Path(p));return s;
  }
  function polygons(layer,visit){
    if(!layer)return;
    for(let i=0;i<layer.length;i++){
      const f=layer.feature(i);if(f.type!==3)continue;
      for(const polygon of classifyRings(f.loadGeometry())){
        // Clip MVT buffer coordinates to this tile before drawing its neighbour.
        const rings=polygon.map(r=>clip(r.map(p=>[p.x*size/f.extent,p.y*size/f.extent]),size)).filter(r=>r.length>=3);
        if(rings.length)visit(rings,f.properties);
      }
    }
  }
  polygons(layers.landcover??layers.land??layers.landuse,(rings,p)=>{
    if(!/wood|forest|grass|park|scrub|meadow/.test(p.class??p.kind))return;
    paint(rings,4);
  });
  polygons(layers.water??layers.water_polygons,(rings)=>{
    paint(rings,10);
    const flat=new T.ShapeGeometry(shape(rings)).rotateX(-Math.PI/2);
    const geom=subdivideWater(flat,Math.max(28,size/48));flat.dispose();
    const pos=geom.attributes.position;
    for(let j=0;j<pos.count;j++)pos.setY(j,height(pos.getX(j),pos.getZ(j))+.16);
    batch(water,geom);
  });
  polygons(layers.building??layers.buildings,(rings,p)=>{
    const outer=rings[0],cx=outer.reduce((v,a)=>v+a[0],0)/outer.length,cz=outer.reduce((v,a)=>v+a[1],0)/outer.length;
    const top=Math.max(2,Math.min(700,Number(p.render_height??p.height??9)||9)),bottom=Math.max(0,Number(p.render_min_height??p.min_height)||0);
    if(bottom>=top)return;
    if(bottom<2)paint(rings,5,top);
    const base=Math.min(...outer.map(a=>height(...a)))-.15,roof=height(cx,cz)+top;
    const g=new T.ExtrudeGeometry(shape(rings),{depth:Math.max(.3,roof-base-bottom),bevelEnabled:false}).rotateX(-Math.PI/2).translate(0,base+bottom,0);
    batch(materials.building,g);
    if(top>14&&outer.length<48){
      const rise=.38;
      for(let j=1;j<outer.length;j++){
        const [x,z]=outer[j-1],[xx,zz]=outer[j],len=Math.hypot(xx-x,zz-z);if(len<.6)continue;
        batch(materials.trim,new T.BoxGeometry(len,rise,.19).rotateY(-Math.atan2(zz-z,xx-x)).translate((xx+x)/2,roof+rise/2,(zz+z)/2));
      }
      if(ctx.isPointInPath(cx*dimension/size,cz*dimension/size,'evenodd')&&top>28)
        batch(materials.trim,new T.BoxGeometry(2.6,1.1,1.8).translate(cx,roof+.55,cz));
    }
  });
  function ribbon(points,width,offset,raise,material,ground){
    const pos=[],uv=[];for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);if(len<.05)continue;
      const corners=[];for(const p of [a,b])for(const side of [-.5,.5]){
        const x=p.x+(-dz/len)*(offset+side*width),z=p.z+(dx/len)*(offset+side*width);
        corners.push([x,ground(x,z)+raise,z]);
      }
      for(const k of [0,1,2,2,1,3]){pos.push(...corners[k]);uv.push(k%2,Math.floor(k/2));}
    }
    if(!pos.length)return;
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();batch(material,g);
  }
  for(const [layer,air] of [[layers.transportation??layers.streets,false],[layers.aeroway,true]]){
    if(!layer)continue;
    for(let i=0;i<layer.length;i++){
      const f=layer.feature(i),p=f.properties,kind=p.class??p.kind??p.type;
      if(f.type!==2||p.brunnel==='tunnel'||(!air&&!/motorway|trunk|primary|secondary|tertiary|minor|residential|service|street|unclassified/.test(kind)))continue;
      for(const line of f.loadGeometry()){
        const way=line.map(q=>new T.Vector3(q.x*size/f.extent,0,q.y*size/f.extent));
        if(way.length<2)continue;
        const highway=/motorway|trunk/.test(kind),w=air?(kind==='runway'?46:18):highway?15:/primary|secondary/.test(kind)?11:6.8;
        const curve=new T.CatmullRomCurve3(way,false,'centripetal'),length=curve.getLength();
        if(length<1)continue;
        const points=curve.getPoints(Math.min(400,Math.max(way.length-1,Math.ceil(length/9))));
        const mid=way[Math.floor(way.length/2)],elev=height(mid.x,mid.z);
        const ground=air?()=>elev:height;
        if(air)strips.push({points,width:w,elev,name:p.ref??p.name});
        ctx.beginPath();points.forEach((v,j)=>j?ctx.lineTo(v.x,v.z):ctx.moveTo(v.x,v.z));ctx.strokeStyle='rgb('+(air?8:2)+',0,0)';ctx.lineWidth=w;ctx.stroke();
        ribbon(points,w,0,.09,materials.road,ground);
        ribbon(points,air?.42:.13,0,.12,air?materials.white:materials.yellow,ground);
        if(!air){
          roads.push({points,width:w,mode:p.oneway===1?1:p.oneway===-1?2:0,speed:highway?28:12});
          ribbon(points,highway?.25:.42,w*.5,.19,materials.trim,ground);
          ribbon(points,highway?.25:.42,-w*.5,.19,materials.trim,ground);
          let next=15;for(let j=1;j<points.length;j++){
            next-=points[j].distanceTo(points[j-1]);if(next>0)continue;next+=30;
            const v=points[j],d=v.clone().sub(points[j-1]).normalize();
            fixtures.push({x:v.x-d.z*(w*.5+1),z:v.z+d.x*(w*.5+1),angle:Math.atan2(d.z,d.x),highway});
          }
        }
      }
    }
  }
  polygons(layers.aeroway,(rings,p)=>{
    if(!['runway','taxiway','apron'].includes(p.class??p.type))return;
    const ring=rings[0],cx=ring.reduce((sum,v)=>sum+v[0],0)/ring.length,cz=ring.reduce((sum,v)=>sum+v[1],0)/ring.length;
    const elev=height(cx,cz);paint(rings,8);
    const g=new T.ShapeGeometry(shape(rings)).rotateX(-Math.PI/2).translate(0,elev+.055,0);
    batch(materials.road,g);strips.push({polygon:ring,elev,width:0,points:[],name:p.ref??p.name});
  });
  const mask=ctx.getImageData(0,0,dimension,dimension).data;
  const index=(x,z)=>4*(Math.min(dimension-1,Math.max(0,Math.floor(z/size*dimension)))*dimension+Math.min(dimension-1,Math.max(0,Math.floor(x/size*dimension))));
  const cell=(x,z)=>mask[index(x,z)];
  const coast=new Uint8Array(256*256);
  for(let j=0;j<256;j++)for(let i=0;i<256;i++)coast[j*256+i]=cell((i+.5)*size/256,(j+.5)*size/256)===10?255:0;
  const tex=new T.DataTexture(coast,256,256,T.RedFormat);tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearFilter;tex.needsUpdate=true;
  water.uniforms.coast={value:tex};tile.coast=tex;
  for(let z=4;z<size;z+=8)for(let x=4;x<size;x+=8)if(cell(x,z)===4){
    const seed=Math.sin(x*4.75+z*11.13)*43758.5,u=x+(seed-Math.floor(seed)-.5)*7,v=z+Math.sin(seed)*3;
    if(cell(u,v)===4)trees.push({x:u,z:v,seed:Math.abs(Math.sin(seed))});
  }
  for(const [material,list] of batches){
    const geometry=mergeGeometries(list);for(const g of list)g.dispose();
    if(geometry){geometry.computeBoundingSphere();group.add(new T.Mesh(geometry,material));}
  }
  return {roads,trees,fixtures,strips,cell,roofHeight(x,z){const i=index(x,z);return Math.max(3,mask[i+1]*3+mask[i+2]/80);}};
}
function clip(points,size){
  for(const [axis,edge,sign] of [[0,0,1],[1,0,1],[0,size,-1],[1,size,-1]]){
    const out=[];let a=points.at(-1);if(!a)break;
    for(const b of points){
      const insideA=(a[axis]-edge)*sign>=0,insideB=(b[axis]-edge)*sign>=0;
      if(insideA!==insideB){const t=(edge-a[axis])/(b[axis]-a[axis]);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}
      if(insideB)out.push(b);a=b;
    }points=out;
  }return points;
}

function subdivideWater(flat,limit){
  const verts=flat.attributes.position,idx=flat.index.array,pos=[],uv=[];
  const p=i=>[verts.getX(i),verts.getZ(i)];
  function triangle(a,b,c){
    const edges=[[a,b,c],[b,c,a],[c,a,b]];
    const length=e=>(e[0][0]-e[1][0])**2+(e[0][1]-e[1][1])**2;
    const [u,v,w]=edges.reduce((best,e)=>length(e)>length(best)?e:best);
    if(length([u,v])>limit*limit){
      const m=[(u[0]+v[0])*.5,(u[1]+v[1])*.5];triangle(u,m,w);triangle(m,v,w);return;
    }
    for(const v of [a,b,c]){pos.push(v[0],0,v[1]);uv.push(0,0);}
  }
  for(let i=0;i<idx.length;i+=3)triangle(p(idx[i]),p(idx[i+1]),p(idx[i+2]));
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();return g;
}
