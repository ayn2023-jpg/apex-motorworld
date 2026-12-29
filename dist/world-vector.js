import {clusterScenery,sceneryDrawRanges} from './scenery-ranges.js';
import {updateShoreline} from './world-ground.js';
import {speedLimit,crossSection} from './road-rules.js';
import {geographic} from './world-sources.js';
import {architecture,wallEdges,HOUSE,STONE} from './us-architecture.js';
import * as T from './vendor/three.module.js';
import Pbf from './vendor/pbf.js';
import {VectorTile,classifyRings} from './vendor/vector-tile.js';
import {mergeGeometries} from './vendor/utils/BufferGeometryUtils.js';
import {fetchTile,sources,tileURL} from './world-sources.js';
import {roadProfile,roadSurfaces} from './world-road-surface.js';
import {applySpatialLayers} from './gt-overlays.js';

async function vectorBlob(source,t,signal){
  const json=JSON.parse(await (await fetchTile(source,signal,-3)).text());
  const tile=json.tiles[0];if(t.z>json.maxzoom)throw Error('Vector zoom exceeds source maximum');
  return fetchTile(new URL(tileURL(tile,t.z,t.x,t.y),source).href,signal,-2);
}
export async function vectors(t,signal){
  if(t.source){
    const blob=await fetchTile(t.source.tile('vector',t.x,t.y),signal,-2);
    let bytes=await blob.arrayBuffer();
    if(new Uint8Array(bytes,0,1)[0]===31)bytes=await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const base=new VectorTile(new Pbf(new Uint8Array(bytes))).layers;
    if(!t.source.spatial)return base;
    try{
      const extra=await fetch(t.source.tile('features',t.x,t.y),{signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])});
      return extra.ok?applySpatialLayers(base,await extra.json(),t):base;
    }catch{signal.throwIfAborted();return base;}
  }
  let blob;
  try{blob=await vectorBlob(sources.vector,t,signal);}
  catch{signal.throwIfAborted();blob=await vectorBlob(sources.secondary,t,signal);}
  return new VectorTile(new Pbf(new Uint8Array(await blob.arrayBuffer()))).layers;
}
export function buildVectorTile(tile,layers,materials){
  const {size,group,height}=tile,dimension=1024;
  const location=geographic((tile.x+.5)/16384,(tile.y+.5)/16384);
  const ctx=new OffscreenCanvas(dimension,dimension).getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='rgb(1,0,0)';ctx.fillRect(0,0,dimension,dimension);
  ctx.scale(dimension/size,dimension/size);
  const buildings=new OffscreenCanvas(dimension,dimension).getContext('2d',{willReadFrequently:true});
  buildings.scale(dimension/size,dimension/size);
  const roofCanvas=new OffscreenCanvas(512,512),roofContext=roofCanvas.getContext('2d');
  const roofAtlas=new T.CanvasTexture(roofCanvas);roofAtlas.colorSpace=T.SRGBColorSpace;roofAtlas.anisotropy=4;
  const building=materials.building.clone();building.onBeforeCompile=materials.building.onBeforeCompile;
  building.userData={roofAtlas,span:size,base:new T.Vector2(tile.x*16,tile.y*16)};tile.buildingMaterial=building;tile.roofAtlas=roofAtlas;
  tile.addRoofImage=(image)=>{
    if(!image.texture?.image)return;
    const x=(image.x&1)*256,y=(image.y&1)*256;
    // Ground bitmaps arrive flipped for WebGL. Restore north-up rows for the roof atlas.
    roofContext.save();roofContext.translate(x,y+256);roofContext.scale(1,-1);
    roofContext.drawImage(image.texture.image,0,0,256,256);roofContext.restore();roofAtlas.needsUpdate=true;
  };
  const water=materials.water.clone();water.onBeforeRender=materials.water.onBeforeRender;Object.assign(water.uniforms,materials.common);
  water.uniforms.tileSize={value:size};
  tile.waterMaterial=water;
  const batches=new Map(),walls=[],rails=[],walks=[],roads=[],trees=[],fixtures=[],strips=[],waterLevels=[],signs=[];
  function batch(material,geo){
    const plain=geo.index?geo.toNonIndexed():geo;if(plain!==geo)geo.dispose();
    if(!batches.has(material))batches.set(material,[]);batches.get(material).push(plain);
  }
  function paint(rings,code,h=0,canvas=ctx,waterIndex){
    canvas.beginPath();for(const ring of rings){ring.forEach(([x,z],i)=>i?canvas.lineTo(x,z):canvas.moveTo(x,z));canvas.closePath();}
    const g=waterIndex===undefined?Math.min(255,Math.floor(h/3)):waterIndex&255;
    const b=waterIndex===undefined?Math.floor(h%3)*80:waterIndex>>8;
    canvas.fillStyle='rgb('+code+','+g+','+b+')';canvas.fill('evenodd');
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
        const clipped=polygon.map(r=>clip(r.map(p=>[p.x*size/f.extent,p.y*size/f.extent]),size));
        // Clipping can duplicate corners and produce zero-area slivers.
        const clean=clipped.map(path=>{
          const ring=[];
          for(const p of path){
            if(!p.every(Number.isFinite))return [];
            const last=ring.at(-1);
            if(!last||Math.hypot(p[0]-last[0],p[1]-last[1])>.015)ring.push(p);
          }
          if(ring.length<3)return [];
          if(Math.hypot(ring[0][0]-ring.at(-1)[0],ring[0][1]-ring.at(-1)[1])>.015)ring.push(ring[0]);
          else ring[ring.length-1]=ring[0];
          let area=0;
          for(let j=1;j<ring.length;j++)area+=ring[j-1][0]*ring[j][1]-ring[j][0]*ring[j-1][1];
          return Math.abs(area)>.45?ring:[];
        });
        if(clean[0]?.length>=4)visit(clean.filter(r=>r.length>=4),f.properties,f.id);
      }
    }
  }
  polygons(layers.landcover??layers.land??layers.landuse,(rings,p)=>{
    if(/beach|sand/.test([p.class,p.kind,p.subclass].join(' '))){paint(rings,6);return;}
    if(!/wood|forest|grass|park|scrub|meadow/.test(p.class??p.kind))return;
    paint(rings,4);
  });
  polygons(layers.water??layers.water_polygons,(rings)=>{
    const flat=new T.ShapeGeometry(shape(rings)).rotateX(-Math.PI/2);
    const boundary=rings[0],stride=Math.max(1,Math.floor(boundary.length/36));
    const samples=boundary.filter((_,i)=>i%stride===0).map(([x,z])=>height(x,z)).sort((a,b)=>a-b);
    const level=samples[Math.floor(samples.length*.20)]+.16;
    waterLevels.push(level);
    paint(rings,10,0,ctx,waterLevels.length);
    const geom=subdivideWater(flat,Math.max(28,size/48));flat.dispose();
    const pos=geom.attributes.position;
    for(let j=0;j<pos.count;j++)pos.setY(j,level);
    batch(water,geom);
  });
  function buildingMesh(rings,p,id){
    const outer=rings[0],cx=outer.reduce((v,a)=>v+a[0],0)/outer.length,cz=outer.reduce((v,a)=>v+a[1],0)/outer.length;
    const levels=Number(p['building:levels']??p.levels);
    const rawHeight=p.render_height??p.height;
    const measured=Number.parseFloat(rawHeight)*(/ft|feet|'/i.test(String(rawHeight))?.3048:1);
    const top=Math.min(700,measured>1?measured:levels>0?levels*3.15:9);
    const bottom=Math.max(0,Number(p.render_min_height??p.min_height)||0);
    if(bottom>=top)return;
    // Ignore at-grade footprint conflicts before either extrusion or collision rasterization.
    if(bottom<3.5){
      for(let i=1;i<outer.length;i++){
        const a=outer[i-1],b=outer[i],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/1.45));
        for(let k=0;k<n;k++){
          const hit=surface(a[0]+(b[0]-a[0])*k/n,a[1]+(b[1]-a[1])*k/n,undefined,undefined,0);
          if(hit?.publicWay&&hit.inside>.24)return;
        }
      }
    }
    if(bottom<2.8){paint(rings,5,top);paint(rings,255,top,buildings);}
    let low=Infinity,high=-Infinity;
    for(const [x,z] of outer){const h=height(x,z);low=Math.min(low,h);high=Math.max(high,h);}
    if(!Number.isFinite(low+high))return;
    const base=bottom>0?height(cx,cz):low-(tile.source?1.5:.4);
    const roof=Math.max(height(cx,cz)+top,high+Math.min(top,3.5)+bottom);
    const profile=architecture(p,id,outer,tile,top),seed=profile.seed;
    const unique=outer.filter((a,i)=>!i||a[0]!==outer[i-1][0]||a[1]!==outer[i-1][1]);
    if(unique.length>1&&unique[0][0]===unique.at(-1)[0]&&unique[0][1]===unique.at(-1)[1])unique.pop();
    const intact=rings.length===1&&unique.every(([x,z])=>x>.02&&x<size-.02&&z>.02&&z<size-.02);
    const rectangle=intact&&unique.length===4&&unique.every((q,i)=>{
      const a=unique[(i+3)%4],b=unique[(i+1)%4],ax=a[0]-q[0],az=a[1]-q[1],bx=b[0]-q[0],bz=b[1]-q[1];
      return Math.abs(ax*bx+az*bz)<.08*Math.hypot(ax,az)*Math.hypot(bx,bz);
    });
    const roofShape=p['roof:shape']??p.roof_shape;
    const whole=bottom===0&&!p['building:part'];
    const gabled=rectangle&&((whole&&profile.kind===HOUSE&&!roofShape&&seed>.15)||/^(gabled|gable)$/.test(roofShape));
    const terrace=rectangle&&whole&&!roofShape&&profile.kind===STONE&&top>39&&profile.area>300&&seed>.40;
    const roofHeight=Number.parseFloat(p['roof:height']??p.roof_height);
    const crown=Math.min((top-bottom)*.5,gabled?(roofHeight>0?roofHeight:Math.min(3.1,top*.23)):terrace?Math.min(8,top*.105):0);
    const eaves=Math.max(roof-crown,base+bottom+1.5),start=base+bottom;
    function skin(geometry){
      const count=geometry.attributes.position.count,style=new Float32Array(count*4);
      for(let i=0;i<count;i++){style[4*i]=profile.kind;style[4*i+1]=seed;style[4*i+2]=profile.bay;style[4*i+3]=profile.floor;}
      geometry.setAttribute('facadeClass',new T.Float32BufferAttribute(style,4));
      geometry.setAttribute('streetLevel',new T.Float32BufferAttribute(new Float32Array(count).fill(start),1));
      batch(building,geometry);
    }
    function mass(paths,lo,hi){
      skin(new T.ExtrudeGeometry(shape(paths),{depth:Math.max(.25,hi-lo),bevelEnabled:false}).rotateX(-Math.PI/2).translate(0,lo,0));
      walls.push(...wallEdges(paths[0],lo,hi,profile,size));
    }
    mass(rings,start,eaves);
    let roofOutline=outer;
    if(terrace){
      const center=unique.reduce((v,q)=>[v[0]+q[0]/4,v[1]+q[1]/4],[0,0]);
      roofOutline=outer.map(q=>q.map((n,i)=>center[i]+(n-center[i])*(.78+.12*seed)));
      mass([roofOutline],eaves,roof);
    }
    if(gabled){
      const pts=unique.map(q=>new T.Vector3(q[0],eaves,q[1]));
      if(tile.source)for(const p of pts){
        const dx=p.x-cx,dz=p.z-cz,d=Math.hypot(dx,dz)||1;
        p.x+=dx*.50/d;p.z+=dz*.50/d;
      }
      if(pts[0].distanceTo(pts[1])>pts[1].distanceTo(pts[2]))pts.push(pts.shift());
      const r0=pts[0].clone().lerp(pts[1],.5),r1=pts[3].clone().lerp(pts[2],.5);r0.y=r1.y=roof;
      const verts=[];
      for(const tri of [[pts[0],r0,r1],[pts[0],r1,pts[3]],[r0,pts[1],pts[2]],[r0,pts[2],r1],[pts[0],pts[1],r0],[pts[3],r1,pts[2]]]){
        if(new T.Vector3().subVectors(tri[1],tri[0]).cross(new T.Vector3().subVectors(tri[2],tri[0])).y<0)tri.reverse();
        for(const v of tri)verts.push(v.x,v.y,v.z);
      }
      const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(verts,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(verts.length*2/3),2));g.computeVertexNormals();skin(g);
    }
    if(!gabled&&top>14&&roofOutline.length<48){
      const rise=.38;
      for(let j=1;j<roofOutline.length;j++){
        const [x,z]=roofOutline[j-1],[xx,zz]=roofOutline[j],len=Math.hypot(xx-x,zz-z);
        if(len<.6||(x===xx&&(x===0||x===size))||(z===zz&&(z===0||z===size)))continue;
        batch(materials.trim,new T.BoxGeometry(len,rise,.19).rotateY(-Math.atan2(zz-z,xx-x)).translate((xx+x)/2,roof+rise/2,(zz+z)/2));
      }
      if(top>28){
        const inside=(x,z)=>(terrace?[roofOutline]:rings).reduce((hit,ring)=>{
          for(let i=0,j=ring.length-1;i<ring.length;j=i++){
            const a=ring[i],b=ring[j];
            if((a[1]>z)!==(b[1]>z)&&x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])hit=!hit;
          }
          return hit;
        },false);
        const serial=seed-Math.floor(seed);
        const count=1+Math.floor(serial*3);
        const dx=outer[1][0]-outer[0][0],dz=outer[1][1]-outer[0][1],yaw=-Math.atan2(dz,dx);
        for(let k=0;k<count;k++){
          const offset=(k-(count-1)*.5)*4.4,x=cx+offset*Math.cos(yaw),z=cz-offset*Math.sin(yaw);
          if(![[3,3],[-3,3],[3,-3],[-3,-3],[0,0]].every(([a,b])=>inside(x+a,z+b)))continue;
          const h=.78+serial*.66;
          batch(materials.trim,new T.BoxGeometry(2.9,h,1.72).rotateY(yaw).translate(x,roof+h*.5,z));
          for(const side of [-1,1])batch(materials.roofVent,new T.CylinderGeometry(.52,.58,.13,10)
            .translate(x+side*.68*Math.cos(yaw),roof+h+.065,z-side*.68*Math.sin(yaw)));
        }
      }
    }
  }
  // Ground tiles use 192 cells per vector tile, split along x + z.
  // Cut sloping pavement at the same folds so a ridge cannot poke through it.
  const terrainStep=size/192;
  function drape(poly,axis,raise,pos,uv){
    for(;axis<3;axis++){
      let lo=Infinity,hi=-Infinity;
      for(const p of poly){
        const v=axis===2?p[0]+p[1]:p[axis];
        lo=Math.min(lo,v);hi=Math.max(hi,v);
      }
      const edge=(Math.floor((lo+.00001)/terrainStep)+1)*terrainStep;
      if(edge>=hi-.00001)continue;
      const left=[],right=[];
      let a=poly.at(-1),da=(axis===2?a[0]+a[1]:a[axis])-edge;
      for(const b of poly){
        const db=(axis===2?b[0]+b[1]:b[axis])-edge;
        if(da*db<0){
          const t=da/(da-db),point=a.map((v,i)=>v+t*(b[i]-v));
          left.push(point);right.push(point);
        }
        if(db<=0)left.push(b);
        if(db>=0)right.push(b);
        a=b;da=db;
      }
      drape(left,axis+1,raise,pos,uv);
      drape(right,axis,raise,pos,uv);
      return;
    }
    for(let j=2;j<poly.length;j++)for(const [x,z,u,v] of [poly[0],poly[j-1],poly[j]]){
      pos.push(x,height(x,z)+raise,z);uv.push(u,v);
    }
  }
  function ribbon(points,width,offset,raise,material,ground,dashed=false){
    // Share each cross-section between segments so curved curbs and markings have no wedge gaps.
    const pos=[],uv=[];let previous=null,distance=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],a=points[Math.max(0,i-1)],b=points[Math.min(points.length-1,i+1)];
      const before=Math.hypot(p.x-a.x,p.z-a.z),after=Math.hypot(b.x-p.x,b.z-p.z);
      const ax=before?(a.z-p.z)/before:0,az=before?(p.x-a.x)/before:0;
      const bx=after?(p.z-b.z)/after:ax,bz=after?(b.x-p.x)/after:az;
      const length=Math.hypot(ax+bx,az+bz)||1,nx=(ax+bx)/length,nz=(az+bz)/length;
      const miter=1/Math.max(.64,nx*bx+nz*bz);
      const section=[-.5,.5].map(side=>{
        const x=p.x+nx*(offset+side*width)*miter,z=p.z+nz*(offset+side*width)*miter;
        return [x,ground(x,z,p)+raise,z];
      });
      if(previous&&(!dashed||distance%12<5)){const corners=[...previous,...section];for(const tri of [[0,1,2],[2,1,3]]){
        const verts=tri.map(k=>corners[k]);
        const inside=verts.every(([x,,z])=>x>=0&&x<=size&&z>=0&&z<=size);
        if(ground===height && verts.some(([x,y,z],j)=>{
          const [xx,yy,zz]=verts[(j+1)%3];
          return Math.abs(height((x+xx)*.5,(z+zz)*.5)+raise-(y+yy)*.5)>.012;
        })){
          const poly=tri.map(k=>[corners[k][0],corners[k][2],k%2,Math.floor(k/2)]);
          drape(inside?poly:clip(poly,size),0,raise,pos,uv);
        }else if(inside){
          for(const k of tri){pos.push(...corners[k]);uv.push(k%2,Math.floor(k/2));}
        }else{
          const polygon=clip(verts.map(([x,y,z])=>[x,z,y]),size);
          for(let j=2;j<polygon.length;j++)for(const [x,z,y] of [polygon[0],polygon[j-1],polygon[j]]){
            pos.push(x,y,z);uv.push(x,z);
          }
        }
      }}
      distance+=after;
      previous=section;
    }
    if(!pos.length)return;
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();batch(material,g);
  }
  for(const [layer,air] of [[layers.transportation??layers.streets,false],[layers.aeroway,true]]){
    if(!layer)continue;
    for(let i=0;i<layer.length;i++){
      const f=layer.feature(i),p=f.properties,kind=String(p.class??p.kind??p.type??'');
      const foot=!air&&/footway|pedestrian|sidewalk/.test(kind+' '+(p.subclass??''));
      if(f.type!==2||p.brunnel==='tunnel'||(!air&&!foot&&!/motorway|trunk|primary|secondary|tertiary|minor|residential|service|street|unclassified/.test(kind)))continue;
      for(const line of f.loadGeometry()){
        const way=line.map(q=>new T.Vector3(q.x*size/f.extent,0,q.y*size/f.extent));
        if(way.length<2)continue;
        const highway=/motorway|trunk/.test(kind);
        const ramp=!air&&(Number(p.ramp)===1||kind.endsWith('_link'));
        const lanes=Number(p.lanes);
        const direction=Number(p.oneway);
        const mode=direction===-1||p.oneway==='-1'?2:direction===1||p.oneway==='yes'||ramp?1:0;
        const level=Number(p.layer)||(p.brunnel==='bridge'?1:0);
        const bridge=!air&&level>0;
        const widthTag=Number(String(p.width??'').replace(/\s*m$/,''));
        const laneWidth=highway?3.55:/primary|secondary/.test(kind)?3.25:3.05;
        const measured=widthTag>=2.5&&widthTag<=45?widthTag:
          Number.isInteger(lanes)&&lanes>=1&&lanes<=10?lanes*laneWidth+(highway?1.5:.55):null;
        const w=foot?1.65:air?(kind==='runway'?46:18):measured??
          (/^(alley|driveway)$/.test(p.service)?3.35:ramp?4.6:highway?(mode?12.3:15):/primary|secondary/.test(kind)?9.4:mode?4.1:6.8);
        // Keep render and navigation on the same centreline, including tight links and clipped tile seams.
        const curve=new T.CatmullRomCurve3(way,false,'centripetal'),length=curve.getLength();
        if(length<1)continue;
        const points=curve.getPoints(Math.min(950,Math.max(way.length-1,Math.ceil(length/3.7))));
        const mid=way[Math.floor(way.length/2)],elev=height(mid.x,mid.z);
        const profile=air?points:roadProfile(points,height,bridge,level,size);
        const ground=air?()=>elev:bridge?(_x,_z,p)=>p.y:height;
        if(foot){
          if(!bridge)ribbon(profile,w,0,.045,materials.walk,ground);
          continue;
        }
        if(air)strips.push({points,width:w,elev,name:p.ref??p.name});
        if(!bridge){
          ctx.beginPath();points.forEach((v,j)=>j?ctx.lineTo(v.x,v.z):ctx.moveTo(v.x,v.z));ctx.strokeStyle='rgb('+(air?8:2)+',0,0)';ctx.lineWidth=w;ctx.stroke();
        }
        // Consistent priority for overlapping at-grade ribbons. Markings sit above all classes.
        const lift=air?.105:bridge?.10:highway?.097:ramp?.092:/primary|secondary/.test(kind)?.087:kind==='service'?.071:.08;
        ribbon(profile,w,0,lift,materials.road,ground);
        if(bridge){
          ribbon(profile,w+.32,0,lift-.16,materials.trim,ground);
          ribbon(profile,w+.28,0,lift-.60,materials.trim,ground);
        }
        if(air)ribbon(profile,.42,0,lift+.032,materials.white,ground);
        else{
          const section=crossSection(w,!mode,highway,lanes);
          const yellow=location.lon< -52&&location.lon> -172&&location.lat>13&&location.lat<74;
          if(!mode&&w>=5.8){
            const double=yellow&&(/primary|secondary|trunk|motorway/.test(kind)||section.count>1);
            for(const offset of double?[-.115,.115]:[0])ribbon(profile,.114,offset,lift+.032,yellow?materials.yellow:materials.white,ground,!double);
          }
          for(let j=1;j<section.count;j++)for(const center of mode?[0]:[-w/4,w/4])
            ribbon(profile,.117,center+(j-section.count/2)*section.pitch,lift+.032,materials.white,ground,true);
        }
        if(!air){
          const priority=ramp?0:highway?4:/primary|secondary/.test(kind)?3:/tertiary/.test(kind)?2:1;
          const speed=speedLimit(p,priority,location);
          const restricted=p.access==='no'||p.access==='private'||/^(driveway|parking_aisle)$/.test(p.service);
          const taggedSurface=String(p.surface??'').toLowerCase();
          const surface=/gravel|dirt|ground|unpaved|compacted/.test(taggedSurface)?'gravel':
            /cobblestone|sett|paving_stones/.test(taggedSurface)?'cobbles':'road';
          if(!bridge&&!highway&&!ramp&&!restricted&&kind!=='service'&&
            (p.sidewalk==='both'||p.sidewalk==='yes'||p.sidewalk==='left'||p.sidewalk==='right'||
            (p.sidewalk==null&&/residential|minor|street/.test(kind)&&p.name))){
            walks.push({profile,w,lift,sidewalk:p.sidewalk});
          }
          roads.push({points,profile,drivePoints:restricted?null:way,width:w,mode,speed,priority,level,surface,lanes,publicWay:!restricted&&kind!=='service'});
          for(const side of [-1,1]){
            if(w>5||highway||bridge)ribbon(profile,.12,side*(w*.5-.18),lift+.028,mode&&highway&&side===(mode===1?-1:1)&&location.lon< -52&&location.lat>13?materials.yellow:materials.white,ground);
            if(bridge){
              ribbon(profile,.52,side*w*.5,lift+.76,materials.trim,ground);
              for(let j=1;j<profile.length;j++){
                const a=profile[j-1],b=profile[j],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
                if(len<.02)continue;
                const x=(a.x+b.x)*.5+side*dz/len*w*.5,z=(a.z+b.z)*.5-side*dx/len*w*.5;
                if(x<0||z<0||x>size||z>size)continue;
                const rail=new T.BoxGeometry(len+.10,.88,.35).rotateZ(Math.atan2(b.y-a.y,len))
                  .rotateY(-Math.atan2(dz,dx)).translate(x,(a.y+b.y)*.5+lift+.31,z);
                rails.push({x,z,y:(a.y+b.y)*.5+lift,width:.35,depth:len+.1,yaw:Math.atan2(dx,dz),grade:(b.y-a.y)/len,level,rail});

              }
            }
          }
          if(bridge&&length>110){
            const mid=profile[Math.floor(profile.length*.5)];
            const pixel=n=>Math.max(0,Math.min(dimension-1,Math.floor(n*dimension/size)));
            const crossing=ctx.getImageData(pixel(mid.x),pixel(mid.z),1,1).data[0]===10;
            if(crossing||/truss/i.test(String(p['bridge:structure']??'')))truss(profile,w);
          }
          if(!bridge&&!ramp&&(p.ref||p.name)&&length>48){
            const i=Math.floor(points.length*.5),a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,l=Math.hypot(dx,dz)||1;
            const x=b.x-dz/l*(w*.5+1.15),z=b.z+dx/l*(w*.5+1.15);
            if(x>0&&z>0&&x<size&&z<size)signs.push({x,z,y:height(x,z),yaw:Math.atan2(dx,dz),
              text:String(highway?(p.ref??p.name):p.name??p.ref).slice(0,32),kind:highway?'gantry':'street'});
          }
          const lighting=p.lit!=='no'&&(!restricted||p.lit==='yes');
          const spacing=highway?52:33;
          let next=spacing*.5;for(let j=1;(lighting||highway)&&j<points.length;j++){
            next-=points[j].distanceTo(points[j-1]);if(next>0)continue;next+=spacing;
            const v=points[j],d=v.clone().sub(points[j-1]).normalize();
            fixtures.push({level,x:v.x-d.z*(w*.5+1),z:v.z+d.x*(w*.5+1),y:bridge?profile[j].y:undefined,angle:Math.atan2(d.z,d.x),highway,lighting});
          }
        }
      }
    }
  }
  const surface=roadSurfaces(roads,size);
  // Join contiguous sidewalk runs on the same road profile. Drop the curb
  // across intersections, including the ramps at either end of the crossing.
  for(const {profile,w,lift,sidewalk} of walks)for(const side of [-1,1]){
    if((sidewalk==='left'&&side>0)||(sidewalk==='right'&&side<0))continue;
    const span=w<6?1.18:1.65;
    let start=-1;
    for(let j=1;j<=profile.length;j++){
      const a=profile[j-1],b=profile[j];
      let clear=false;
      if(b){
        const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)||1;
        const edge=side*(w*.5+.52)/len;
        const ox=dz*edge,oz=-dx*edge;
        clear=!surface(a.x+ox,a.z+oz,a.y)&&!surface(b.x+ox,b.z+oz,b.y)&&
          !surface((a.x+b.x)*.5+ox,(a.z+b.z)*.5+oz,(a.y+b.y)*.5);
      }
      if(clear&&start<0)start=j-1;
      if(!clear&&start>=0){
        const run=profile.slice(start,j);
        ribbon(run,span,-side*(w*.5+span*.5+.12),lift+.116,materials.walk,height);
        ribbon(run,.155,-side*(w*.5+.055),lift+.124,materials.trim,height);
        start=-1;
      }
    }
  }
  // Leave a gap at deck merges. Draw and collide against the same pieces.
  for(const rail of rails){
    const {x,z,y,level}=rail;
    const junction=surface(x,z,y,undefined,level);
    if(junction?.inside>.67){rail.rail.dispose();rail.skip=true;}
    else batch(materials.trim,rail.rail);
    delete rail.rail;
  }
  polygons(layers.building??layers.buildings,buildingMesh);
  if(tile.source){
    const places=layers.places??layers.poi;
    for(let i=0;i<(places?.length??0);i++){
      const f=places.feature(i),p=f.properties;
      if(f.type!==1||!p.name||!/restaurant|shop|retail|coffee|cafe|hotel|grocery|bakery/i.test(JSON.stringify(p.categories??p.class??p.subclass??'')))continue;
      const q=f.loadGeometry()?.[0]?.[0];if(!q)continue;
      const x=q.x*size/f.extent,z=q.y*size/f.extent;
      const nearest=walls.find(w=>Math.hypot(w.x+w.tx*w.length*.5-x,w.z+w.tz*w.length*.5-z)<15);
      if(!nearest||x<0||z<0||x>size||z>size)continue;
      const a=nearest.x+nearest.tx*nearest.length*.5+nearest.nx*.17;
      const b=nearest.z+nearest.tz*nearest.length*.5+nearest.nz*.17;
      signs.push({x:a,z:b,y:height(a,b),yaw:Math.atan2(nearest.nx,nearest.nz),text:String(p.name).slice(0,32),kind:'store'});
    }
  }
  function truss(profile,width){
    const up=new T.Vector3(0,1,0);
    const beam=(a,b,thickness)=>{
      const axis=new T.Vector3().subVectors(b,a);
      const mesh=new T.BoxGeometry(thickness,axis.length(),thickness);
      mesh.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,axis.normalize()))
        .translate((a.x+b.x)*.5,(a.y+b.y)*.5,(a.z+b.z)*.5);
      batch(materials.bridge,mesh);
    };
    for(let j=0;j<profile.length-1;j+=5){
      const a=profile[j],b=profile[Math.min(j+5,profile.length-1)],dx=b.x-a.x,dz=b.z-a.z,l=Math.hypot(dx,dz)||1;
      const x=(a.x+b.x)*.5,z=(a.z+b.z)*.5,ra=a.y-height(a.x,a.z),rb=b.y-height(b.x,b.z);
      if(x<0||x>size||z<0||z>size||Math.min(ra,rb)<2.75)continue;
      for(const side of [-1,1]){
        const u=side*dz/l*(width*.5+.65),v=-side*dx/l*(width*.5+.65);
        const lowA=new T.Vector3(a.x+u,a.y+.3,a.z+v),lowB=new T.Vector3(b.x+u,b.y+.3,b.z+v);
        const hiA=lowA.clone().addScaledVector(up,7.5),hiB=lowB.clone().addScaledVector(up,7.5);
        beam(hiA,hiB,.32);beam(lowA,lowB,.43);beam(lowA,hiA,.26);
        beam(j%2?hiA:lowA,j%2?lowB:hiB,.24);
        if(j%10===0)beam(new T.Vector3(lowA.x,height(lowA.x,lowA.z)-1.8,lowA.z),lowA,1.2);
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
  const footprint=buildings.getImageData(0,0,dimension,dimension).data;
  const index=(x,z)=>4*(Math.min(dimension-1,Math.max(0,Math.floor(z/size*dimension)))*dimension+Math.min(dimension-1,Math.max(0,Math.floor(x/size*dimension))));
  const cell=(x,z)=>mask[index(x,z)];
  // Lay out roadside props after all roads, including crossing ways, are indexed.
  // The pole, hydrant and each section of rail need their own clearance.
  for(let i=fixtures.length-1;i>=0;i--){
    const p=fixtures[i],dx=Math.cos(p.angle),dz=Math.sin(p.angle);
    const clear=t=>{
      const x=p.x+t*dx,z=p.z+t*dz;
      if(x<.3||x>=size-.3||z<.3||z>=size-.3||surface(x,z,undefined,undefined,p.level))return false;
      if(p.level>0)return true;
      const type=cell(x,z);
      return type!==2&&type!==7&&type!==8&&type!==10&&!footprint[index(x,z)];
    };
    if(!clear(0)){fixtures.splice(i,1);continue;}
    p.hydrant=!p.highway&&p.level===0&&clear(1.3);
    if(p.highway){
      p.rails=[];
      for(const offset of [-10,0,10]){
        let permitted=true;
        for(let j=-5;j<=5;j++)if(!clear(offset+j)){permitted=false;break;}
        if(permitted)p.rails.push(offset);
      }
    }
  }
  const coast=new Uint8Array(256*256);
  updateShoreline(coast,cell,size);
  const shore=(x,z)=>coast[Math.max(0,Math.min(255,Math.floor(z/size*256)))*256+Math.max(0,Math.min(255,Math.floor(x/size*256)))]/255;
  const borders=[];
  const tex=new T.DataTexture(coast,256,256,T.RedFormat);tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearFilter;tex.needsUpdate=true;
  water.uniforms.coast={value:tex};tile.coast=tex;
  for(let z=4;z<size;z+=8)for(let x=4;x<size;x+=8)if(cell(x,z)===4){
    const seed=Math.sin(x*4.75+z*11.13)*43758.5,u=x+(seed-Math.floor(seed)-.5)*7,v=z+Math.sin(seed)*3;
    if(cell(u,v)===4&&!surface(u,v))trees.push({x:u,z:v,seed:Math.abs(Math.sin(seed))});
  }
  // In Performance mode keep a single draw for small batches. For dense
  // scenery, keep whole features together so their bounds include road ends.
  function* renderGroups(){
    for(const [material,list] of batches){
      if(!tile.performance||material===water||list.length<36||
          list.reduce((n,g)=>n+g.attributes.position.count,0)<45000){
        yield [material,list,false];
        continue;
      }
      const cells=new Map();
      for(const g of list){
        const p=g.attributes.position;
        const key=Math.floor(p.getX(0)*6/size)+Math.floor(p.getZ(0)*6/size)*16;
        if(!cells.has(key))cells.set(key,[]);
        cells.get(key).push(g);
      }
      for(const parts of cells.values())yield [material,parts,true];
    }
  }
  for(const [material,list,local] of renderGroups()){
    const cluster=!local&&material!==water&&!material.transparent&&clusterScenery(list,size);
    const geometry=mergeGeometries(cluster?.ordered??list);for(const g of list)g.dispose();
    if(geometry){
      geometry.computeBoundingSphere();
      const mesh=new T.Mesh(geometry,material);mesh.castShadow=material===building;
      mesh.receiveShadow=material!==water;group.add(mesh);
      if(cluster)mesh.drawSceneryRanges=sceneryDrawRanges(cluster.ranges);
      if(local)(tile.scenery??=[]).push(mesh);
      if(material===building||material===water)continue;
      const p=geometry.attributes.position,vertices=[];
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),z=p.getZ(i),y=p.getY(i);
        if(Math.min(x,z,size-x,size-z)>size/256 || cell(x,z)===8)continue;
        const offset=y-height(x,z);
        if(Math.abs(offset)<.45)vertices.push(i,offset);
      }
      if(vertices.length)borders.push({geometry,vertices});
    }
  }
  function refreshBorders(){
    for(const {geometry,vertices} of borders){
      const p=geometry.attributes.position;
      for(let k=0;k<vertices.length;k+=2){const i=vertices[k];p.setY(i,height(p.getX(i),p.getZ(i))+vertices[k+1]);}
      p.needsUpdate=true;geometry.computeBoundingSphere();
    }
  }
  return {walls,rails,roads,trees,fixtures,strips,cell,shore,surface,signs,refreshBorders,
    waterLevel(x,z){
      const i=index(x,z),id=mask[i+1]+256*mask[i+2];
      return mask[i]===10?waterLevels[id-1]:undefined;
    },
    buildingCell(x,z){return footprint[index(x,z)+3]>180;},
    roofHeight(x,z){const i=index(x,z);return Math.max(3,footprint[i+1]*3+footprint[i+2]/80);}};
}
function clip(points,size){
  for(const [axis,edge,sign] of [[0,0,1],[1,0,1],[0,size,-1],[1,size,-1]]){
    const out=[];let a=points.at(-1);if(!a)break;
    for(const b of points){
      const insideA=(a[axis]-edge)*sign>=0,insideB=(b[axis]-edge)*sign>=0;
      if(insideA!==insideB){const t=(edge-a[axis])/(b[axis]-a[axis]);out.push(a.map((v,i)=>v+t*(b[i]-v)));}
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
