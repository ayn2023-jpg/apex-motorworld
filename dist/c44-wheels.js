import * as THREE from './vendor/three.module.js';

// The uploaded C44 stores all four tires and rims in shared model meshes.
export function rigC44(scene){
  const wheels=[];
  for(const [front,z] of [[true,2.50],[false,-3.66]])for(const side of [-1,1]){
    const pivot=new THREE.Group(),spin=new THREE.Group();
    pivot.position.set(side*(front?1.48:1.44),-.263,z);pivot.add(spin);scene.add(pivot);
    wheels.push({pivot,spin,front,side});
  }
  for(const key of ['model_9','model_10']){
    const mesh=scene.getObjectByName(key);
    if(!mesh?.isMesh)continue;
    const original=mesh.geometry,p=original.attributes.position,index=original.index;
    const count=index?.count??p.count,groups=Array.from({length:5},()=>[]);
    for(let i=0;i<count;i+=3){
      const a=index?.getX(i)??i,b=index?.getX(i+1)??(i+1),c=index?.getX(i+2)??(i+2);
      const x=(p.getX(a)+p.getX(b)+p.getX(c))/3,z=(p.getZ(a)+p.getZ(b)+p.getZ(c))/3;
      const id=wheels.findIndex(({pivot,side})=>x*side>1.02&&Math.abs(z-pivot.position.z)<.87);
      const subset=groups[id<0?4:id];subset.push(a,b,c);
    }
    groups.forEach((vertices,i)=>{
      if(!vertices.length)return;
      const geometry=new THREE.BufferGeometry(),remap=new Map(),selected=[];
      const indices=vertices.map(vertex=>{
        if(!remap.has(vertex)){remap.set(vertex,selected.length);selected.push(vertex);}
        return remap.get(vertex);
      });
      for(const [name,attr] of Object.entries(original.attributes)){
        const values=new Float32Array(selected.length*attr.itemSize);
        for(let j=0;j<selected.length;j++)for(let k=0;k<attr.itemSize;k++)values[j*attr.itemSize+k]=attr.getComponent(selected[j],k);
        geometry.setAttribute(name,new THREE.BufferAttribute(values,attr.itemSize));
      }
      if(i<4){
        const {pivot,spin}=wheels[i];const {x,y,z}=pivot.position;
        geometry.translate(-x,-y,-z);spin.add(new THREE.Mesh(geometry,mesh.material));
      }else scene.add(new THREE.Mesh(geometry,mesh.material));
      geometry.setIndex(indices);
    });
    mesh.removeFromParent();original.dispose();
  }
  for(const wheel of wheels)if(!wheel.spin.children.length)wheel.pivot.removeFromParent();
  return wheels.filter(wheel=>wheel.pivot.parent);
}
