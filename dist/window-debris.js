import * as T from './vendor/three.module.js';

// One bounded pool in world space. Settled chips survive changing floors.
export function windowDebris(scene){
  const cap=640,states=[],o=new T.Object3D();
  let head=0,mesh;
  function emit(hit,ray,room){
    if(!mesh){
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute([-.45,0,-.36,.61,0,-.13,-.23,0,.7],3));
      geo.computeVertexNormals();
      const mat=new T.MeshStandardMaterial({color:0xb9deef,side:T.DoubleSide,transparent:true,depthWrite:false,
        opacity:.67,metalness:.22,roughness:.14});
      mesh=new T.InstancedMesh(geo,mat,cap);mesh.count=0;mesh.frustumCulled=false;
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);scene.add(mesh);
    }
    const rnd=Math.random,site=room.site;
    const count=23+Math.floor(rnd()*24);
    const local=room.root.worldToLocal(hit.point.clone());
    for(let i=0;i<count;i++){
      const size=.018+rnd()**2*.115;
      const spread=(rnd()-.5)*4.6;
      const speed=.46+2.8*rnd();
      const v=ray.direction.clone().multiplyScalar(speed);
      v.x+=spread;v.z+=(rnd()-.5)*4.6;v.y=1.9*rnd();
      const angle=rnd()*6.28;
      const outside=local.z>-.2&&v.x*site.nx+v.z*site.nz>0;
      const y=outside?site.y:room.root.position.y;
      states[head]={p:hit.point.clone(),v,size,aspect:.34+.89*rnd(),angle,spin:(rnd()-.5)*24,
        floor:y+.012+.009*rnd(),rest:false};
      head=(head+1)%cap;
    }
    mesh.count=states.length;tick(0);
  }
  function tick(dt){
    if(!mesh)return;
    let dirty=false;
    for(let i=0;i<states.length;i++){
      const s=states[i];if(s.rest)continue;
      dirty=true;
      s.v.y-=9.81*dt;s.p.addScaledVector(s.v,dt);
      s.angle+=s.spin*dt;
      if(s.p.y<=s.floor){
        s.p.y=s.floor;s.v.multiplyScalar(.33);s.v.y=Math.min(1.06,-s.v.y*.64);
        if(s.v.y<.34)s.rest=true;
      }
      o.position.copy(s.p);
      o.rotation.set(s.rest?0:s.angle*.62,s.angle,s.rest?0:s.angle*.37);
      o.scale.set(s.size,1,s.size*s.aspect);o.updateMatrix();mesh.setMatrixAt(i,o.matrix);
    }
    if(dirty)mesh.instanceMatrix.needsUpdate=true;
  }
  function dispose(){
    if(!mesh)return;
    mesh.removeFromParent();mesh.dispose();mesh.geometry.dispose();mesh.material.dispose();
  }
  return {emit,tick,dispose};
}
