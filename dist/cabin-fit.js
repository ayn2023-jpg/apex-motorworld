import * as THREE from './vendor/three.module.js';

// Factory GLBs store the instrument hood and the rest of the dash in one trim mesh.
// Separate the hood by connected geometry so the new screen can sit behind the wheel.
export function removeLegacyCowl(interior,wheel,bezelZ){
  if(!Number.isFinite(bezelZ))return;
  const point=new THREE.Vector3();
  interior.traverse(mesh=>{
    if(!mesh.isMesh||!/^trim(?:_tan)?$/i.test(mesh.material?.name??''))return;
    const geo=mesh.geometry,position=geo.attributes.position,index=geo.index;
    if(!index||!position)return;
    const parent=new Int32Array(position.count);
    const positions=new Map();
    function root(i){
      while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
      return i;
    }
    function join(a,b){parent[root(a)]=root(b);}
    for(let i=0;i<position.count;i++){
      parent[i]=i;
      const key=[position.getX(i),position.getY(i),position.getZ(i)].map(x=>Math.round(x*10000)).join('/');
      if(positions.has(key))join(i,positions.get(key));else positions.set(key,i);
    }
    for(let i=0;i<index.count;i+=3){join(index.getX(i),index.getX(i+1));join(index.getX(i),index.getX(i+2));}
    const bounds=new Map();
    for(let i=0;i<position.count;i++){
      const id=root(i);
      if(!bounds.has(id))bounds.set(id,new THREE.Box3());
      bounds.get(id).expandByPoint(point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld));
    }
    const discard=new Set();
    for(const [id,{min,max}] of bounds){
      const width=max.x-min.x,depth=max.z-min.z;
      if(width>.19&&width<.46&&depth<.31&&min.y>wheel.y+.067&&max.y<wheel.y+.40&&
        min.z>bezelZ-.050&&min.z<bezelZ+.105&&Math.abs((min.x+max.x)*.5-wheel.x)<.12)discard.add(id);
    }
    if(!discard.size)return;
    const retained=[];
    for(let i=0;i<index.count;i+=3){
      const a=index.getX(i);
      if(!discard.has(root(a)))retained.push(a,index.getX(i+1),index.getX(i+2));
    }
    geo.setIndex(retained);
  });
}
