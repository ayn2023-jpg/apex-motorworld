import * as THREE from './vendor/three.module.js';

export async function loadAerialTexture(url,renderer) {
  const map=await new THREE.TextureLoader().loadAsync(url);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  return map;
}

export function makeAerialTerrain(data,map,wetness,night,waterLevel,coverage=null,snow={value:0}) {
  const {minX,minZ,width,depth}=data.meta;
  const terrain=new THREE.Group();
  if(!map)return terrain;
  const material=new THREE.MeshBasicMaterial({map,alphaTest:.42,color:0xffffff,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-3});
  material.onBeforeCompile=shader=>{
    shader.uniforms.aerialWetness=wetness;
    shader.uniforms.aerialNight=typeof night==='boolean'?{value:Number(night)}:night;
    shader.uniforms.aerialSnow=snow;
    if(coverage){
      shader.uniforms.aerialCover={value:coverage.texture};
      shader.uniforms.aerialGrid={value:new THREE.Vector2(coverage.columns,coverage.rows)};
      shader.uniforms.aerialTileSize={value:data.meta.tileSize};
      shader.uniforms.aerialOrigin={value:new THREE.Vector2(data.meta.minX,data.meta.minZ)};
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 vCoveragePoint;')
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvCoveragePoint = position.xz;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
        '#include <common>\nvarying vec2 vCoveragePoint;\nuniform sampler2D aerialCover;\nuniform vec2 aerialGrid;\nuniform float aerialTileSize;\nuniform vec2 aerialOrigin;')
        .replace('#include <alphatest_fragment>',
          '#include <alphatest_fragment>\nvec2 tile=(floor((vCoveragePoint-aerialOrigin)/aerialTileSize)+.5)/aerialGrid;\nif(texture2D(aerialCover,tile).r>.5)discard;');
    }
    shader.uniforms.beachOffset={value:new THREE.Vector2(12/width,12/depth)};
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform float aerialWetness;\nuniform float aerialNight;\nuniform float aerialSnow;\nuniform vec2 beachOffset;')
      .replace('#include <color_fragment>',`#include <color_fragment>
        float inland=min(min(texture2D(map,vMapUv+vec2(beachOffset.x,0.)).a,
          texture2D(map,vMapUv-vec2(beachOffset.x,0.)).a),
          min(texture2D(map,vMapUv+vec2(0.,beachOffset.y)).a,
          texture2D(map,vMapUv-vec2(0.,beachOffset.y)).a));
        float beach=(1.-smoothstep(.13,.74,inland))*smoothstep(.36,.77,diffuseColor.a);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.42,.32,.20),beach*.52);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.61,.72,.80),(1.-beach)*smoothstep(.02,.9,aerialSnow)*.84);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.14,.19,.27),aerialNight)*(1.-aerialWetness*.28);
      `);
  };
  material.customProgramCacheKey=()=>coverage?'aerial-covered-tiles':'aerial-overview';
  const region=1920,interval=80;
  for(let z=minZ;z<minZ+depth;z+=region)for(let x=minX;x<minX+width;x+=region){
    const w=Math.min(region,minX+width-x),d=Math.min(region,minZ+depth-z);
    let land=false;
    for(let j=0;j<=d&&!land;j+=interval)for(let i=0;i<=w;i+=interval){
      if(data.isCoastalLand(x+i,z+j)||data.getCell(x+i,z+j,true)){land=true;break;}
    }
    if(!land)continue;
    const geometry=new THREE.PlaneGeometry(w,d,Math.ceil(w/interval),Math.ceil(d/interval));
    geometry.rotateX(-Math.PI/2).translate(x+w*.5,0,z+d*.5);
    const p=geometry.attributes.position,uv=geometry.attributes.uv;
    for(let i=0;i<p.count;i++){
      const px=p.getX(i),pz=p.getZ(i);
      p.setY(i,Math.max(waterLevel+.018,data.getHeight(px,pz)-.78));
      uv.setXY(i,(px-minX)/width,1-(pz-minZ)/depth);
    }
    geometry.computeBoundingSphere();
    const mesh=new THREE.Mesh(geometry,material);
    mesh.renderOrder=-9;
    terrain.add(mesh);
  }
  return terrain;
}
