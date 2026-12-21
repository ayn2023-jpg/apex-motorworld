import * as T from './vendor/three.module.js';
import {sources,tileURL,fetchTile,pixels,coverURL} from './world-sources.js';
export function groundDetail(material,wet,semantic){
  material.onBeforeCompile=s=>{
    s.uniforms.groundWet=wet;
    if(semantic)Object.assign(s.uniforms,semantic);
    s.vertexShader='varying vec3 closePos;varying float rangeM;\n'+s.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nclosePos=position;rangeM=length(mvPosition.xyz);');
    s.fragmentShader='varying vec3 closePos;varying float rangeM;uniform float groundWet;\n'+
      (semantic?'uniform sampler2D groundTint;uniform vec3 groundFrame;\n':'')+s.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
      ${semantic?'diffuseColor.rgb*=texture2D(groundTint,(closePos.xz+groundFrame.xy)/groundFrame.z).rgb;':''}
      vec3 terrainN=normalize(cross(dFdx(closePos),dFdy(closePos)));
      vec3 weights=pow(abs(terrainN),vec3(4.));weights/=max(.0001,weights.x+weights.y+weights.z);
      vec3 grain=fract(sin(vec3(dot(floor(closePos.yz*11.),vec2(17.3,41.7)),dot(floor(closePos.xz*12.),vec2(21.9,51.2)),dot(floor(closePos.xy*11.),vec2(73.2,13.5))))*4375.54);
      float closeMask=1.-smoothstep(34.,80.,rangeM);
      float detailNoise=dot(grain-.5,weights)*closeMask;
      diffuseColor.rgb*=1.+detailNoise*.18;
    `).replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\nnormal=normalize(normal+vec3(detailNoise*.085,0.,detailNoise*.04));')
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor*=1.-groundWet*.24;');
  };
}

export function updateShoreline(coast,cell,size){
  for(let j=0;j<256;j++)for(let i=0;i<256;i++)coast[j*256+i]=cell((i+.5)*size/256,(j+.5)*size/256)===10?255:0;
  // Encode shore distance in texels without treating every tile border as a beach.
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const i=y*256+x;
    if(x)coast[i]=Math.min(coast[i],coast[i-1]+1);
    if(y)coast[i]=Math.min(coast[i],coast[i-256]+1);
  }
  for(let y=255;y>=0;y--)for(let x=255;x>=0;x--){
    const i=y*256+x;
    if(x<255)coast[i]=Math.min(coast[i],coast[i+1]+1);
    if(y<255)coast[i]=Math.min(coast[i],coast[i+256]+1);
  }
  for(let i=0;i<coast.length;i++)coast[i]=Math.min(255,Math.round(coast[i]*size/256*255/45));
}

export function semanticGround(features,size){
  const side=128,pixels=new Uint8Array(side*side*4);
  const colors={1:[137,137,114],2:[78,81,83],3:[165,164,146],4:[109,135,78],5:[139,134,118],
    6:[205,183,137],8:[94,95,93],10:[177,154,115]};
  for(let row=0;row<side;row++)for(let col=0;col<side;col++){
    const kind=features.cell((col+.5)*size/side,(row+.5)*size/side);
    const color=colors[kind]??colors[1];
    const i=(row*side+col)*4;
    pixels[i]=color[0];pixels[i+1]=color[1];pixels[i+2]=color[2];pixels[i+3]=255;
  }
  const texture=new T.DataTexture(pixels,side,side,T.RGBAFormat);
  texture.colorSpace=T.SRGBColorSpace;texture.minFilter=T.LinearFilter;texture.magFilter=T.LinearFilter;texture.needsUpdate=true;
  return texture;
}
// Semantic classes use the actual ESA categorical raster; highway labels and
// blue text on cartographic maps are not vector collision geometry.
export async function enrichLandscape(c,materials,onChange){
  const signal=c.controller.signal;
  const requests=await Promise.allSettled([
    fetchTile(tileURL(sources.hydro,14,c.x,c.y),signal,7).then(pixels),
    fetchTile(coverURL(14,c.x,c.y),signal,7).then(pixels),
    fetchTile(tileURL(sources.transport,14,c.x,c.y),signal,8,false).then(pixels)
  ]);
  if(signal.aborted)return;
  const [hydro,cover,transport]=requests.map(r=>r.status==='fulfilled'?r.value:null);
  if(!hydro&&!cover)return;
  const old=c.features.cell,water=[],uv=[],spacing=c.size/96;
  function sample(image,x,z){
    if(!image)return -1;
    return 4*(Math.min(image.height-1,Math.max(0,Math.floor(z/c.size*image.height)))*image.width+Math.min(image.width-1,Math.max(0,Math.floor(x/c.size*image.width))));
  }
  const roadInk=(x,z)=>{const i=sample(transport,x,z);if(i<0)return false;
    const rgba=transport.data;return rgba[i+3]>160&&Math.max(rgba[i],rgba[i+1],rgba[i+2])-Math.min(rgba[i],rgba[i+1],rgba[i+2])>35;};
  const blue=(x,z)=>{const i=sample(hydro,x,z),p=hydro?.data;
    return i>=0&&p[i+3]>170&&p[i+2]>p[i]+22&&p[i+2]>p[i+1]+3;};
  const biome=(x,z)=>{const i=sample(cover,x,z);return i<0||cover.data[i+3]===0?0:cover.data[i];};
  const wet=(x,z)=>{const b=biome(x,z);return old(x,z)===1&&(b===80||(!b&&blue(x,z)&&blue(x+8,z)&&blue(x,z+8)));};
  const wetCells=new Uint8Array(96*96);
  for(let j=0;j<96;j++)for(let i=0;i<96;i++){
    const x=i*spacing,z=j*spacing,u=x+spacing/2,v=z+spacing/2;
    if(wet(u,v)){
      wetCells[j*96+i]=1;
      for(const [dx,dz] of [[0,0],[0,1],[1,1],[0,0],[1,1],[1,0]]){
        const a=x+dx*spacing,b=z+dz*spacing;water.push(a,c.height(a,b)+.17,b);uv.push(dx,dz);
      }
    }else if(old(u,v)===1&&biome(u,v)===10&&!roadInk(u,v)){
      c.features.trees.push({x:u,z:v,seed:Math.abs(Math.sin(i*.73+j*1.34))});
    }
  }
  c.features.trees=c.features.trees.filter(p=>!roadInk(p.x,p.z)&&!wet(p.x,p.z));
  c.features.cell=(x,z)=>{const k=old(x,z);if(k!==1)return k;
    const i=Math.min(95,Math.max(0,Math.floor(x/spacing))),j=Math.min(95,Math.max(0,Math.floor(z/spacing)));
    return wetCells[j*96+i]?10:k;};
  if(water.length){
    const shore=c.coast.image.data;
    updateShoreline(shore,c.features.cell,c.size);
    c.coast.needsUpdate=true;
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(water,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();c.group.add(new T.Mesh(g,c.waterMaterial));
  }onChange();
}
export async function reliefTexture(t){
  const signal=t.controller.signal;
  // Relief sources provide lighting only. Elevations always come from Terrarium.
  const y=t.y>>1,x=t.x>>1,z=14;
  let relief;
  try{relief=await pixels(await fetchTile(tileURL(sources.relief,z,x,y),signal,9));}
  catch{signal.throwIfAborted();relief=await pixels(await fetchTile(tileURL(sources.hillshade,z,x,y),signal,9,false));}
  const normal=await pixels(await fetchTile(tileURL(sources.normals,z,x,y),signal,9));
  signal.throwIfAborted();
  const w=128,bytes=new Uint8Array(4*w*w);
  for(let j=0;j<w;j++)for(let i=0;i<w;i++){
    const u=((t.x%2)+(i+.5)/w)/2,v=((t.y%2)+1-(j+.5)/w)/2;
    const at=p=>4*(Math.floor(v*p.height)*p.width+Math.floor(u*p.width));
    const a=at(normal),b=at(relief),k=(j*w+i)*4,shade=(relief.data[b]-128)*.09;
    bytes[k]=128+(normal.data[a]-128)*.6+shade;bytes[k+1]=128-(normal.data[a+1]-128)*.6;bytes[k+2]=245;bytes[k+3]=255;
  }
  const tex=new T.DataTexture(bytes,w,w);tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearFilter;tex.needsUpdate=true;return tex;
}
