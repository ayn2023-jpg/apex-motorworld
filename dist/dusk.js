import * as T from './vendor/three.module.js';

export const dusk=dark=>T.MathUtils.smoothstep(dark,.36,.78);

// A fixed budget keeps the number of light uniforms independent of city density.
export function lampPool(parent) {
  const lights=Array.from({length:3},()=>{
    const light=new T.PointLight(0xffd59a,0,23,2);
    parent.add(light);
    return light;
  });
  const sites=new Set(),point=new T.Vector3(),matrix=new T.Matrix4();
  let last=-Infinity;
  return {sites,update(position,time,dark){
    const power=245*dusk(dark);
    for(const lamp of lights)lamp.visible=power>0;
    if(!power){for(const lamp of lights)lamp.intensity=0;last=-Infinity;return;}
    if(time>=last&&time-last<.14)return;
    last=time;
    const nearest=[];
    for(const mesh of sites){
      if(!mesh.parent||!mesh.visible||!mesh.parent.visible)continue;
      mesh.updateWorldMatrix(true,false);
      for(let i=0;i<mesh.count;i++){
        mesh.getMatrixAt(i,matrix);
        if(matrix.elements[5]===0)continue;
        point.copy(mesh.geometry.boundingSphere.center).applyMatrix4(matrix).applyMatrix4(mesh.matrixWorld);
        const d=Math.hypot(point.x-position.x,point.z-position.z);
        if(d>=70||nearest.length===lights.length&&d>=nearest.at(-1).d)continue;
        nearest.push({d,p:point.clone()});
        nearest.sort((a,b)=>a.d-b.d);
        if(nearest.length>lights.length)nearest.pop();
      }
    }
    for(const [i,lamp] of lights.entries()){
      const spot=nearest[i];
      lamp.intensity=spot?power*(1-T.MathUtils.smoothstep(spot.d,40,70)):0;
      if(spot){lamp.position.copy(spot.p);lamp.position.y-=.38;}
    }
  },dispose(){for(const lamp of lights)lamp.removeFromParent();sites.clear();}};
}
