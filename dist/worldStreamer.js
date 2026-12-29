import {facadeRelief} from './us-architecture.js';
import {roofImagery} from './roof-imagery.js';
import {streamSky} from './stream-sky.js';
import {makeEnvironment} from './landscape.js?v=15';
import {groundDetail,reliefTexture,enrichLandscape,semanticGround} from './world-ground.js';
import * as T from './vendor/three.module.js';
import {tileURL,mercator,geographic,sources,fetchTile,aerialTile,pixels,coverURL} from './world-sources.js';
import {vectors,buildVectorTile} from './world-vector.js?v=2';
import {buildRoadGraph} from './world-road-graph.js';
import {detailBubble,worldMaterials} from './proximityRealism.js';
import {makeAirports} from './airports.js?v=25';
import {loadCityData,makeCityLandscape,waterLevel} from './manhattan.js?v=38';
import {marinas} from './boats.js?v=38';
import {compileWorld} from './gt-shaders.js';
import {gtSigns} from './gt-signs.js';

export const worldMap={id:'usa',name:'World',kind:'Open world',tag:'Bundled NYC and worldwide map streaming',weather:'dynamic'};
export const destinations=[
  ['Midtown',40.7580,-73.9855],['JFK Airport',40.6441,-73.7817],['LaGuardia Airport',40.7734,-73.8722],
  ['Los Angeles International Airport',33.9425,-118.4081],['Chicago',41.882,-87.624],['Seattle',47.609,-122.337],
  ['Grand Canyon',36.059,-112.137],['Anchorage',61.217,-149.90],['Honolulu',21.307,-157.858],
  ['Paris',48.857,2.345],['Berlin',52.517,13.389],['Toronto',43.649,-79.385],['São Paulo',-23.55,-46.644],['Mexico City',19.432,-99.138],
  ['Miami',25.774,-80.194],['Minneapolis',44.975,-93.268],['Houston',29.756,-95.365],['Denver',39.747,-104.986],
  ['San Francisco',37.789,-122.397],['Boston',42.361,-71.058],['Washington, DC',38.897,-77.025]
];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
// Align the live XYZ tiles to the NAD83 Long Island survey used by the bundled city.
const reference=mercator(40.7,-74);
const cityOrigin={x:-533.4,z:4174.132694};
const span=30366656.56;
const local=(u,v)=>({x:cityOrigin.x+(u-reference.u)*span,z:cityOrigin.z+(v-reference.v)*span});
const uv=(x,z)=>({u:reference.u+(x-cityOrigin.x)/span,v:reference.v+(z-cityOrigin.z)/span});
const nearSurvey=(x,z,margin=0)=>x>=-22800-margin&&x<25440+margin&&z>=-20400-margin&&z<27360+margin;
export function liveData(start=destinations[0],initialSurvey=null,surveyStart=null,tileSource=null){
  const selections=tileSource?tileSource.starts.map(([lat,lon,name])=>[name,lat,lon]):destinations;
  const points=selections.map(([name,lat,lon],i)=>{const {u,v}=mercator(lat,lon);return {...local(u,v),name,id:i+1,heading:.5};});
  const origin=mercator(start[1],start[2]);
  const startPoint={...local(origin.u,origin.v),name:start[0],heading:.51,...surveyStart,id:100};
  const chunks=new Map(),images=new Map();
  function lookup(x,z){const {u,v}=uv(x,z);return chunks.get(Math.floor(u*16384)+'/'+Math.floor(v*16384));}
  function cell(x,z,render){if(data.usingSurvey&&nearSurvey(x,z))return data.survey.getCell(x,z,render);
    const c=lookup(x,z);return c?.features?.cell(x-c.ox,z-c.oz)??1;}
  function surface(x,z,previous,heading,level){
    const c=lookup(x,z);
    const hit=c?.features?.surface(x-c.ox,z-c.oz,previous,heading,level);
    if(!hit||hit.level>0)return hit??null;
    // The mesh drapes across the hill as well as along it. Match both derivatives.
    const u=x-c.ox,v=z-c.oz;
    hit.y=c.height(u,v);
    hit.slopeX=(c.height(u+1,v)-c.height(u-1,v))*.5;
    hit.slopeZ=(c.height(u,v+1)-c.height(u,v-1))*.5;
    return hit;
  }
  function waterLevelAt(x,z){
    const c=lookup(x,z);
    return c?.features?.waterLevel(x-c.ox,z-c.oz)??height(x,z)+.16;
  }
  function height(x,z){const c=lookup(x,z);if(!c)return 0;
    const u=x-c.ox,v=z-c.oz;
    if(c.features?.cell(u,v)===8){
      for(const strip of c.features.strips){
        for(const p of strip.points)if(Math.hypot(p.x-u,p.z-v)<strip.width*.57)return strip.elev;
        if(strip.polygon){let inside=false;const a=strip.polygon;
          for(let i=0,j=a.length-1;i<a.length;j=i++)if((a[i][1]>v)!==(a[j][1]>v)&&u<(a[j][0]-a[i][0])*(v-a[i][1])/(a[j][1]-a[i][1])+a[i][0])inside=!inside;
          if(inside)return strip.elev;}
      }
    }
    return c.height(u,v);
  }
  const airportPoints=Object.entries(tileSource?.airports??{}).map(([code,airport])=>{
    const point=([lat,lon])=>{const {u,v}=mercator(lat,lon);const p=local(u,v);return [p.x,p.z];};
    const terminal=point(airport.terminal);
    const runways=airport.runways.map(r=>({...r,a:point(r.a),b:point(r.b)}));
    const runway=runways[0],gate=terminal;
    return {code,name:code,terminal,runways,active:runway.name,gate,taxiOut:[gate,runway.a],taxiIn:[runway.b,gate]};
  });
  let liveTraffic={points:[],edges:[]},liveAirports=airportPoints,surveyRequest;
  const surveyAt=(x,z)=>data.usingSurvey&&nearSurvey(x,z);
  const startBounds=local(0,0);
  const data={live:true,spec:worldMap,uv,local,span,chunks,images,startPoint,tileSource,surfaceOnly:!!tileSource,
    survey:initialSurvey,usingSurvey:false,inNewYork:tileSource?()=>false:nearSurvey,
    loadNYC(){return data.survey?Promise.resolve(data.survey):
      (surveyRequest??=loadCityData().then(survey=>data.survey=survey).finally(()=>{surveyRequest=null;}));},
    meta:{spawns:[startPoint,...points],landmarks:[],minX:startBounds.x,minZ:startBounds.z,width:span,depth:span,
      get airports(){return data.usingSurvey?data.survey.meta.airports:liveAirports;},
      set airports(value){liveAirports=value;}},
    getCell:cell,getHeight:(x,z)=>surveyAt(x,z)?data.survey.getHeight(x,z):height(x,z),
    roadSurface(x,z,previous,heading,level){return surveyAt(x,z)?null:surface(x,z,previous,heading,level);},
    buildingCell(x,z,type){
      if(surveyAt(x,z))return data.survey.buildingCell(x,z,type);
      const c=lookup(x,z);
      return c?.features?.buildingCell(x-c.ox,z-c.oz)??false;
    },
    usesSurvey:surveyAt,
    waterDepth:(x,z)=>{if(surveyAt(x,z))return data.survey.waterDepth(x,z);if(cell(x,z)!==10)return 0;for(const r of [2,6,18,42])if(cell(x-r,z)!==10||cell(x+r,z)!==10||cell(x,z-r)!==10||cell(x,z+r)!==10)return r*.23;return 14;},
    boatDepth:(x,z)=>surveyAt(x,z)?data.survey.boatDepth(x,z):data.waterDepth(x,z),
    getWaterLevel:(x,z)=>surveyAt(x,z)?waterLevel:waterLevelAt(x,z),
    isCoastalLand:(x,z)=>surveyAt(x,z)?data.survey.isCoastalLand(x,z):cell(x,z)!==10,
    obstacleHeight:(x,z)=>{if(surveyAt(x,z))return data.survey.obstacleHeight(x,z);
      const c=lookup(x,z);return c?.features?.roofHeight(x-c.ox,z-c.oz)??18;},
    get traffic(){return data.usingSurvey?data.survey.traffic:liveTraffic;},
    set traffic(value){liveTraffic=value;},
    get liveAirports(){return liveAirports;},airportPoints,
    version:0,toGPS:(x,z)=>{const {u,v}=uv(x,z);return geographic(u,v);}};
  data.marinas=[...marinas,...[['San Francisco Bay',37.808,-122.397],['Seattle Waterfront',47.607,-122.353]].map(([name,lat,lon],i)=>{
    const q=mercator(lat,lon);return {...local(q.u,q.v),id:'live-dock-'+i,name,heading:0,marina:true};
  })];
  if(tileSource?.kind==='demo')data.marinas=data.marinas.filter(dock=>{
    const {u,v}=uv(dock.x,dock.z);return tileSource.supported(Math.floor(u*16384),Math.floor(v*16384));
  });
  return data;
}
function terrainTexture(blob){
  return createImageBitmap(blob,{imageOrientation:'flipY'}).then(image=>{
    const t=new T.Texture(image);t.colorSpace=T.SRGBColorSpace;t.needsUpdate=true;t.anisotropy=4;return t;
  });
}
function disposeTexture(texture){texture?.image?.close?.();texture?.dispose();}
function release(tile){
  for(const remove of tile.releaseRails??[])remove();
  tile.roofAtlas?.dispose();tile.buildingMaterial?.dispose();tile.coast?.dispose();tile.waterMaterial?.dispose();
  tile.groundTint?.dispose();
  tile.controller.abort();tile.group.removeFromParent();
  tile.group.traverse(m=>{m.geometry?.dispose();if(m.userData.ownMaterial){
    disposeTexture(m.material.map);disposeTexture(m.material.normalMap);m.material.dispose();
  }});
}
async function makeLiveWorld(scene,renderer,course,quality,options){
  const data=course.data,source=data.tileSource,tiles=data.chunks,images=data.images,roofs=roofImagery(),
    materials=worldMaterials(roofs,source,options),bubble=detailBubble(scene,source,options),relief=facadeRelief(scene);
  const signs=source?gtSigns(scene):null;
  const ambient=new T.HemisphereLight(0xc6e3ff,0x97897b,1.7),sun=new T.DirectionalLight(0xffe0ba,2.8);
  const shadowSize=source&&options.gtAsset&&!quality.performance?4096:quality.shadow;
  sun.castShadow=true;sun.shadow.mapSize.set(shadowSize,shadowSize);
  Object.assign(sun.shadow.camera,{left:-112,right:112,top:112,bottom:-112,near:5,far:1350});
  sun.shadow.normalBias=.12;sun.shadow.bias=-.00012;
  scene.add(ambient,sun,sun.target);scene.fog=new T.FogExp2(0xafc4ce,.000008);scene.background=new T.Color(0x9ebcd4);
  const sky=streamSky(scene,source,options);
  let environment=makeEnvironment(renderer,[0x5688ac,0xb5c8cd],false);
  scene.environment=environment.texture;
  const sunDirection=new T.Vector3();
  const fallbackTint=new T.DataTexture(new Uint8Array([137,137,114,255]),1,1,T.RGBAFormat);
  fallbackTint.colorSpace=T.SRGBColorSpace;fallbackTint.needsUpdate=true;
  let roofRetryKey='',trailTime=-1,trailIndex=0;
  let stopped=false,centerKey='',rain=0,dark=0,graphDirty=false,failures=0,graphTime=0,originX=0,originZ=0;
  const nearBounds=new T.Vector4(),middleBounds=new T.Vector4();
  // Subtract in double precision before passing bounds to the GPU. Absolute
  // map coordinates can lose metres of precision in a float shader.
  function updateCutout(tile){
    const b=tile.z===10?nearBounds:middleBounds;
    tile.cutout.value.set(b.x-tile.ox,b.y-tile.oz,b.z-tile.ox,b.w-tile.oz);
  }
  const info=document.getElementById('world-source-status');if(info)info.hidden=false;
  function makeTile(x,y,z){
    const size=data.span/2**z,{x:ox,z:oz}=data.local(x/2**z,y/2**z),group=new T.Group();
    group.position.set(ox,0,oz);scene.add(group);
    return {x,y,z,size,ox,oz,group,source,controller:new AbortController(),height:()=>0,retry:0};
  }
  function requestChunk(x,y){
    const key=x+'/'+y;let c=tiles.get(key);
    if(c&&(!c.retry||performance.now()<c.retry))return c;
    if(c)release(c);
    c=makeTile(x,y,14);c.performance=quality.performance;tiles.set(key,c);
    const signal=c.controller.signal;
    c.task=(async()=>{
      const [dem,layers]=await Promise.allSettled([
        fetchTile(source?source.tile('elevation',x,y):tileURL(sources.height,14,x,y),signal,-4).then(pixels),vectors(c,signal)
      ]);signal.throwIfAborted();
      if(dem.status==='fulfilled'){
        const {width:w,height:h,data:rgb}=dem.value;
        const heights=new Float32Array(w*h);
        for(let i=0;i<heights.length;i++)heights[i]=rgb[4*i]*256+rgb[4*i+1]+rgb[4*i+2]/256-32768;
        c.dem={heights,w,h};
        function sample(i,j){
          if(i>=0&&j>=0&&i<w&&j<h)return heights[j*w+i];
          const dx=Math.floor(i/w),dy=Math.floor(j/h);
          const neighbor=tiles.get((c.x+dx)+'/'+(c.y+dy))?.dem;
          if(neighbor&&neighbor.w===w&&neighbor.h===h)return neighbor.heights[(j-dy*h)*w+i-dx*w];
          return heights[clamp(j,0,h-1)*w+clamp(i,0,w-1)];
        }
        c.height=(x,z)=>{
          const u=x/c.size*w-.5,v=z/c.size*h-.5,i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j;
          return (1-b)*(sample(i,j)*(1-a)+sample(i+1,j)*a)+b*(sample(i,j+1)*(1-a)+sample(i+1,j+1)*a);
        };
        const demHeight=c.height,step=c.size/192;
        c.height=(x,z)=>{
          const u=x/step,v=z/step,i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j;
          const nw=demHeight(i*step,j*step),ne=demHeight((i+1)*step,j*step);
          const sw=demHeight(i*step,(j+1)*step);
          if(a+b<=1)return nw+(ne-nw)*a+(sw-nw)*b;
          const se=demHeight((i+1)*step,(j+1)*step);
          return se+(sw-se)*(1-a)+(ne-se)*(1-b);
        };
      }
      if(layers.status==='fulfilled'){
        c.features=buildVectorTile(c,layers.value,materials);
        c.releaseRails=c.features.rails.filter(r=>!r.skip).map(r=>course.addSolid({...r,
          x:r.x+c.ox,z:r.z+c.oz,liveDeck:true}));
        if(source)c.groundTint=semanticGround(c.features,c.size);
        for(const image of images.values())if(image.z===15&&(image.x>>1)===x&&(image.y>>1)===y)c.addRoofImage(image);graphDirty=true;data.version++;renderer.shadowMap.needsUpdate=true;
        if(!source)void enrichLandscape(c,materials,()=>{
          data.version++;
          for(const image of images.values())if(image.z===15&&(image.x>>1)===x&&(image.y>>1)===y)displace(image);
        }).catch(()=>{});
      }
      for(const image of images.values()){
        if(image.z!==15)continue;
        const dx=(image.x>>1)-x,dy=(image.y>>1)-y;
        if(!dx&&!dy)displace(image);
        else if(Math.abs(dx)<=1&&Math.abs(dy)<=1)displace(image,true);
      }
      for(const neighbor of tiles.values())if(neighbor!==c&&Math.abs(neighbor.x-x)<=1&&Math.abs(neighbor.y-y)<=1)neighbor.features?.refreshBorders();
      if(dem.status==='rejected'||layers.status==='rejected')throw Error('A terrain or street layer is unavailable');
    })().catch(()=>{if(!signal.aborted){c.retry=performance.now()+30000;failures++;}});
    return c;
  }
  function displace(t,borderOnly=false){
    const g=t.surface?.geometry;if(!g)return;
    const p=g.attributes.position;
    const chunk=tiles.get((t.x>>1)+'/'+(t.y>>1));
    if(!chunk?.dem)return;
    if(t.semantic){
      t.semantic.groundTint.value=chunk.groundTint??fallbackTint;
      t.semantic.groundFrame.value.set(t.ox-chunk.ox,t.oz-chunk.oz,chunk.size);
    }
    const edge=t.size/64;
    for(let i=0;i<p.count;i++){
      const u=p.getX(i),v=p.getZ(i);
      if(borderOnly&&u>edge&&v>edge&&u<t.size-edge&&v<t.size-edge)continue;
      const x=t.ox+u,z=t.oz+v,lx=x-chunk.ox,lz=z-chunk.oz;
      const surface=chunk.features?.cell(lx,lz);
      const h=surface===8?data.getHeight(x,z):chunk.height(lx,lz);
      const water=surface===10?chunk.features.waterLevel(lx,lz):undefined;
      const bed=surface===10?.48+1.4*(chunk.features.shore(lx,lz)??1):0;
      p.setY(i,Math.min(water??Infinity,h)-bed-.035);
    }
    p.needsUpdate=true;g.computeVertexNormals();g.computeBoundingSphere();t.surface.visible=true;
  }
  function imageTile(x,y,z,priority){
    if(y<0||y>=2**z||x<0||x>=2**z)return;
    const key=[z,x,y].join('/');let t=images.get(key);
    if(t&&(!t.retry||performance.now()<t.retry))return t;
    if(t)release(t);t=makeTile(x,y,z);images.set(key,t);
    const div=z===15?96:z===10?24:12,geo=new T.PlaneGeometry(t.size,t.size,div,div).rotateX(-Math.PI/2).translate(t.size/2,0,t.size/2);
    const mat=new T.MeshStandardMaterial({color:source?(z===15?0xffffff:0x728870):z===15?0x87877a:0x678183,roughness:.92,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:2});
    if(source&&z===15)t.semantic={groundTint:{value:fallbackTint},groundFrame:{value:new T.Vector3(0,0,t.size)}};
    if(z===15)groundDetail(mat,materials.common.wet,t.semantic);
    else{
      t.cutout={value:new T.Vector4()};
      updateCutout(t);
      mat.onBeforeCompile=s=>{
        s.uniforms.inner=t.cutout;
        s.vertexShader='varying vec2 terrainGPS;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nterrainGPS=position.xz;');
        s.fragmentShader='uniform vec4 inner;varying vec2 terrainGPS;\n'+s.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif(all(greaterThanEqual(terrainGPS,inner.xy))&&all(lessThan(terrainGPS,inner.zw))) discard;');
      };
    }
    const mesh=new T.Mesh(geo,mat);mesh.receiveShadow=z===15;mesh.userData.ownMaterial=true;t.group.add(mesh);t.surface=mesh;
    mesh.visible=false;
    if(z===15)displace(t);else mesh.position.y=z===10?-120:-520;
    const signal=t.controller.signal;
    function coarse(raw){
      if(signal.aborted)return;
      const p=geo.attributes.position;
      for(let i=0;i<p.count;i++){
        const a=clamp(Math.floor(p.getX(i)/t.size*raw.width),0,raw.width-1),b=clamp(Math.floor(p.getZ(i)/t.size*raw.height),0,raw.height-1);
        const n=4*(b*raw.width+a);p.setY(i,raw.data[n]*256+raw.data[n+1]+raw.data[n+2]/256-32768);
      }
      p.needsUpdate=true;geo.computeVertexNormals();geo.computeBoundingSphere();mesh.position.y=-2;mesh.visible=true;
    }
    if(source){
      if(source.kind==='full'&&z!==15)void fetchTile(source.tile('elevation',x,y,z),signal,18).then(pixels).then(coarse).catch(()=>{
        if(!signal.aborted)t.retry=performance.now()+25000;
      });
      return t;
    }
    t.task=aerialTile(z,x,y,signal,priority).then(terrainTexture).then(texture=>{
      if(signal.aborted){disposeTexture(texture);return;}
      if(z!==15)fetchTile(tileURL(sources.height,z,x,y),signal,18).then(pixels).then(coarse).catch(()=>{});
      t.texture=texture;
      if(z===15)tiles.get((x>>1)+'/'+(y>>1))?.addRoofImage?.(t);
      mat.map=texture;mat.color.set(0xffffff);mat.needsUpdate=true;
      if(z!==15)mesh.visible=true;
    }).catch(()=>{if(!signal.aborted){t.retry=performance.now()+25000;failures++;}});
    return t;
  }
  function schedule(p,first=false){
    const {u,v}=data.uv(p.x,p.z),a=Math.floor(u*32768),b=Math.floor(v*32768);
    // Inner nine first. Request the outer and horizon rings on subsequent updates.
    const radius=first?1:3;
    function bounds(z,r,uniform){
      const n=2**z,x=Math.floor(u*n),y=Math.floor(v*n),a=data.local((x-r)/n,(y-r)/n),b=data.local((x+r+1)/n,(y+r+1)/n);
      uniform.set(a.x,a.z,b.x,b.z);
    }
    bounds(15,radius,nearBounds);bounds(10,source?1:3,middleBounds);
    for(const tile of images.values())if(tile.cutout)updateCutout(tile);
    for(let r=0;r<=radius;r++)for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
      if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
      const x=a+dx,y=b+dz;
      if(source&&!source.supported(x>>1,y>>1))continue;
      imageTile(x,y,15,r);if(r<=(first?0:source?3:1))requestChunk(x>>1,y>>1);
      if(!source&&!first&&r===0){const tile=images.get([15,x,y].join('/'));
        if(tile&&!tile.normalRequested){tile.normalRequested=true;reliefTexture(tile).then(tex=>{if(tile.controller.signal.aborted)tex.dispose();else{tile.surface.material.normalMap=tex;tile.surface.material.needsUpdate=true;}}).catch(()=>{});}}

    }
    if(source?.kind!=='demo'&&!first)for(const z of [10,8]){
      const radius=source?1:z===10?3:2,x=Math.floor(u*2**z),y=Math.floor(v*2**z);
      for(let r=0;r<=radius;r++)for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++)
        if(Math.max(Math.abs(i),Math.abs(j))===r)imageTile(x+i,y+j,z,12+r);
    }
    for(const [key,t] of images){
      const r=t.z===15?radius:t.z===10?(source?1:3):2;if(Math.abs(t.x-Math.floor(u*2**t.z))>r||Math.abs(t.y-Math.floor(v*2**t.z))>r){release(t);images.delete(key);}
    }
    for(const [key,c] of tiles)if(Math.abs(c.x-(a>>1))>1||Math.abs(c.y-(b>>1))>1){release(c);tiles.delete(key);graphDirty=true;data.version++;}
  }
  let scheduledTile='';
  if(source)data.updateWorldCenter=(lat,lon)=>{
    const {u,v}=mercator(lat,lon),key=Math.floor(u*32768)+'/'+Math.floor(v*32768);
    if(key===scheduledTile)return;
    scheduledTile=key;schedule(data.local(u,v));
  };
  function roads(){
    data.traffic=buildRoadGraph(tiles.values());graphDirty=false;
    const fields=[];
    for(const c of tiles.values())for(const strip of c.features?.strips??[]){
      if(strip.width<30||strip.points.length<2)continue;const first=strip.points[0],last=strip.points.at(-1);
      const a=[first.x+c.ox,first.z+c.oz],b=[last.x+c.ox,last.z+c.oz],terminal=[(a[0]+b[0])/2,(a[1]+b[1])/2];
      const near=data.meta.spawns.filter(p=>p.name.endsWith("Airport")).sort((p,q)=>Math.hypot(p.x-terminal[0],p.z-terminal[1])-Math.hypot(q.x-terminal[0],q.z-terminal[1]))[0];
      const code=near&&Math.hypot(near.x-terminal[0],near.z-terminal[1])<5000?({2:"KJFK",3:"KLGA",4:"KLAX"}[near.id]??"Local"):"Local";
      fields.push({code,terminal,runways:[{name:strip.name||"Runway",a,b,width:strip.width}]});
    }data.meta.airports=[...data.airportPoints,...fields.filter(field=>!data.airportPoints.some(known=>
      Math.hypot(known.terminal[0]-field.terminal[0],known.terminal[1]-field.terminal[1])<4500))];
  }
  async function prepare(p){
    const {u,v}=data.uv(p.x,p.z),x=Math.floor(u*16384),y=Math.floor(v*16384);
    if(source&&!source.supported(x,y))throw Error('Outside the demo area.');
    const c=requestChunk(x,y);
    schedule(p,true);
    if(source||p.livePoint||p.marina)await c.task;else await Promise.race([c.task,sleep(2800)]);
    if((source||p.livePoint)&&(!c.dem||!c.features))throw Error('Terrain and streets could not load for this destination. Check your connection and retry.');
    if(graphDirty)roads();
    if(c.features){
      let best=Infinity;
      for(const r of c.features.roads)if(r.drivePoints)for(let i=1;i<r.points.length;i++){
        const a=r.points[i-1],b=r.points[i],dx=b.x-a.x,dz=b.z-a.z;
        const f=clamp(((p.x-c.ox-a.x)*dx+(p.z-c.oz-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
        const x=c.ox+a.x+dx*f,z=c.oz+a.z+dz*f,gap=Math.hypot(x-p.x,z-p.z);
        if(gap<best){best=gap;c.spawn={x,z,heading:r.mode===2?Math.atan2(-dx,-dz):Math.atan2(dx,dz)};}
      }if(best<180&&!p.marina)Object.assign(p,c.spawn);
    }
  }
  if(source)await prepare(data.startPoint);
  const configs=source?data.airportPoints.filter(field=>Math.hypot(field.terminal[0]-data.startPoint.x,field.terminal[1]-data.startPoint.z)<4300).slice(0,2):null;
  if(configs?.length){
    const {u,v}=data.uv(data.startPoint.x,data.startPoint.z),x=Math.floor(u*16384),y=Math.floor(v*16384);
    await Promise.all( [-1,0,1].flatMap(dz=>[-1,0,1].filter(dx=>source.supported(x+dx,y+dz))
      .map(dx=>requestChunk(x+dx,y+dz).task)));
  }
  const airportCourse=configs?{...course,data:Object.create(data,{meta:{value:{...data.meta,airports:configs}}})}:course;
  const airports=await makeAirports(scene,airportCourse,materials.common.night);
  airports.nearest=(x,z)=>data.liveAirports.find(f=>Math.hypot(x-f.terminal[0],z-f.terminal[1])<1700);
  return {airports,prepare,restoreGraphics(){
      environment.dispose();environment=makeEnvironment(renderer,[0x5688ac,0xb5c8cd],false);scene.environment=environment.texture;
    },precompile(camera){return compileWorld(renderer,scene,camera);},
    setSnow(amount){materials.common.snow=amount;},get night(){return dark>.55;},get wetness(){return rain;},
    update(camera,p,t,wet,fog,state){
      if(stopped)return;
      const {u,v}=data.uv(p.x,p.z),key=Math.floor(u*32768)+'/'+Math.floor(v*32768)+'/'+Math.floor(t/12);
      if(key!==centerKey){centerKey=key;schedule(p);}
      if(!source&&(Math.floor(u*262144)!==roofs.center.x||Math.floor(v*262144)!==roofs.center.y||key!==roofRetryKey)){roofs.update(u,v);roofRetryKey=key;}
      if(graphDirty&&t-graphTime>2){roads();graphTime=t;}
      rain=wet;dark=options.daylight==='night'?1:options.daylight==='cycle'?(1-Math.cos(t*.006))*.5:0;
      ambient.intensity=1.82-dark*1.21;sun.intensity=(3.96-dark*3.6)*(1-.46*wet);
      ambient.groundColor.setRGB(.62-.53*dark,.42-.35*dark,.296-.21*dark);
      const palette=options.lightingStyle;
      const sunset=options.daylight==='golden'?(palette==='blue'?.33:1):
        options.daylight==='cycle'?Math.pow(Math.sin(t*.006),2)*.85:palette==='warm'?.28:0;
      const angle=options.daylight==='cycle'?t*.006:0;
      sunDirection.set(-.62*Math.cos(angle)+.4*Math.sin(angle),.66-sunset*.54,.43).normalize();
      sun.target.position.copy(p);sun.position.copy(p).addScaledVector(sunDirection,850);
      sun.color.setRGB(1,.89-.26*sunset,(palette==='blue'?.78:.71)-.39*sunset).lerp(ambient.color,dark);
      materials.common.sunDir.value.copy(sunDirection);
      scene.environmentIntensity=(.9-.77*dark)*(1-.27*wet);
      sky.update(camera,t,dark,wet,fog,sunset,sunDirection,options.ultraFx==='on',source?data.toGPS(p.x,p.z):null);
      scene.background.setRGB(.39-dark*.36,.56-dark*.51,.68-dark*.60);scene.fog.color.copy(scene.background);
      scene.fog.density=.000008+fog*.0007;if(camera.far!==140000){camera.far=140000;camera.updateProjectionMatrix();}
      const uniforms=materials.common;uniforms.time.value=t;uniforms.wet.value=wet;uniforms.night.value=dark;
      uniforms.wake.value.set(p.x,p.z,state?.boat?clamp(Math.abs(state.v)/8,0,1):0,0);uniforms.heading.value=state?.yaw??0;
      if(state?.boat&&Math.abs(state.v)>1&&t-trailTime>.35){
        uniforms.trail.value[trailIndex++%12].set(p.x,p.z,t,Math.min(1,Math.abs(state.v)/10));trailTime=t;
      }
      if(quality.performance){
        const air=!!state?.aircraft||camera.position.y-p.y>90;
        const range=({compact:550,standard:720,extended:1050,panorama:1650})[options.viewDistance]??720;
        if(!air)scene.fog.density=Math.max(scene.fog.density,2.25/range);
        for(const tile of tiles.values()){
          if(!tile.scenery)continue;
          const x=camera.position.x-tile.ox,z=camera.position.z-tile.oz;
          for(const mesh of tile.scenery){
            const {center,radius}=mesh.geometry.boundingSphere;
            mesh.visible=air||(center.x-x)**2+(center.z-z)**2<=(range+radius)**2;
          }
        }
      }
      bubble.update(p,tiles.values(),data.version,t,dark);
      relief.update(camera.position,tiles.values(),data.version);
      signs?.update(p,tiles.values(),data.version);
      if(source)airports.update(p,t,wet,state?.aircraft?state:null);
      if(info)info.textContent=source?source.name+' · Mapzen/AWS · OpenFreeMap © OpenMapTiles © OpenStreetMap contributors':
        (failures?'Live World · Some layers retrying':'Live World')+' · USGS / AWS / OpenFreeMap © OpenMapTiles © OpenStreetMap contributors · Esri';
    },
    render(camera,draw){
      if(Math.hypot(camera.position.x-originX,camera.position.z-originZ)>2000){originX=camera.position.x;originZ=camera.position.z;}
      materials.common.origin.value.set(originX,originZ);
      const x=camera.position.x,z=camera.position.z;
      const root=scene.parent??scene;
      root.position.set(-originX,0,-originZ);camera.position.x-=originX;camera.position.z-=originZ;
      try{draw();}finally{camera.position.x=x;camera.position.z=z;root.position.set(0,0,0);if(originX||originZ)root.updateMatrixWorld(true);camera.updateMatrixWorld();}
    },
    dispose(){stopped=true;if(info)info.hidden=true;for(const t of [...tiles.values(),...images.values()])release(t);tiles.clear();images.clear();
      signs?.dispose();relief.dispose();roofs.dispose();fallbackTint.dispose();sun.shadow.dispose();scene.environment=null;environment.dispose();sky.dispose();bubble.dispose();for(const m of Object.values(materials))m.dispose?.();scene.remove(ambient,sun,sun.target);}
  };
}

export async function makeStreamWorld(scene,renderer,course,quality,options){
  const data=course.data;
  const liveScene=new T.Scene(),surveyScene=new T.Scene();
  scene.add(liveScene,surveyScene);
  surveyScene.visible=false;
  const live=await makeLiveWorld(liveScene,renderer,course,quality,options);
  const info=document.getElementById('world-source-status');
  let survey,loadingSurvey,stopped=false,retryAt=0,snow;
  const active=()=>data.usingSurvey?survey:live;
  function switchRegion(enable){
    if(enable===data.usingSurvey)return;
    surveyScene.visible=enable;
    liveScene.visible=!enable;
    data.usingSurvey=enable;
    data.version++;
    renderer.shadowMap.needsUpdate=true;
  }
  async function surveyWorld(point){
    if(survey)return survey;
    if(!loadingSurvey){
      loadingSurvey=(async()=>{
        const city=await data.loadNYC();
        if(stopped)return;
        const surveyCourse={...course,data:city,spawn:()=>point};
        const result=await makeCityLandscape(surveyScene,renderer,surveyCourse,quality,options);
        if(stopped){result.airports.dispose();result.dispose();return;}
        survey=result;
        if(snow)survey.setSnow(snow);
        return survey;
      })().finally(()=>{loadingSurvey=null;});
    }
    return loadingSurvey;
  }
  async function prepare(point){
    if(data.inNewYork(point.x,point.z)){
      const world=await surveyWorld(point);
      if(stopped)return;
      await world.prepare(point);
      switchRegion(true);
    }else{
      await live.prepare(point);
      if(!stopped)switchRegion(false);
    }
  }
  await prepare(data.startPoint);
  course.spawn(data.startPoint);
  const airports={
    nearest(x,z){return (survey&&data.inNewYork(x,z)?survey:live).airports.nearest(x,z);},
    status(x,z){return active().airports.status(x,z);},
    sound(position){return active().airports.sound(position);},
    selectPilot(plane){return active().airports.selectPilot(plane);},
    showPilot(state,time){active().airports.showPilot(state,time);},
    updateResponse(state,time,enabled){return active().airports.updateResponse(state,time,enabled);},
    dispose(){survey?.airports.dispose();live.airports.dispose();},
  };
  return {airports,prepare,restoreGraphics(){live.restoreGraphics();survey?.restoreGraphics();},precompile(camera){return active().precompile?.(camera);},
    setSnow(amount){snow=amount;live.setSnow(amount);survey?.setSnow(amount);},
    get railroad(){return active().railroad;},get services(){return active().services;},get night(){return active().night;},get wetness(){return active().wetness;},
    update(camera,position,time,rain,fog,state,flightTime,frameRate){
      if(stopped)return;
      const inside=data.inNewYork(position.x,position.z);
      if(inside&&survey)switchRegion(true);
      else if(!inside)switchRegion(false);
      if(!survey&&!loadingSurvey&&data.inNewYork(position.x,position.z,1500)&&performance.now()>=retryAt){
        const target=inside?position.clone():{...data.startPoint};
        if(!data.inNewYork(target.x,target.z))Object.assign(target,local(...Object.values(reference)));
        surveyWorld(target).catch(error=>{retryAt=performance.now()+30000;console.warn('NYC survey did not finish loading',error);});
      }
      const world=active(),layer=data.usingSurvey?surveyScene:liveScene;
      world.update(camera,position,time,rain,fog,state,flightTime,frameRate);
      scene.fog=layer.fog;
      scene.background=layer.background;
      scene.environment=layer.environment;
      scene.environmentIntensity=layer.environmentIntensity;
      if(data.usingSurvey&&info)info.textContent='World · New York City survey · Bundled map data';
    },
    render(camera,draw){if(data.usingSurvey)draw();else live.render(camera,draw);},
    dispose(){stopped=true;live.dispose();survey?.dispose();},
  };
}
