import * as T from './vendor/three.module.js';

// Steering hubs and pick volumes in normalized vehicle metres. These five
// imports bake the rim, horn pad, badge and switches into upholstery meshes.
const assemblies={
  'apex-van':[[.415,1.115,1.004],.222,.211,.827,1.108],
  'bentley-mulliner':[[.391,.916,.415],.218,.198,.297,.546],
  'mercedes-amg-gt':[[.418,.793,-.045],.219,.209,-.166,.066],
  'toyota-supra':[[.371,.785,.003],.209,.205,-.101,.111],
  'nissan-titan':[[.423,1.257,.907],.244,.239,.747,1.016]
};

export function splitFactoryWheel(interior,id,parts){
  const spec=assemblies[id];
  if(!spec)return;
  const [pivot,rx,ry,minZ,maxZ]=spec,[x,y]=pivot;
  const box=new T.Box3(new T.Vector3(x-rx,y-ry,minZ),new T.Vector3(x+rx,y+ry,maxZ));
  const p=new T.Vector3(),worldBounds=new T.Box3(),jobs=[];
  interior.traverse(mesh=>{
    if(!mesh.isMesh||!mesh.visible||Array.isArray(mesh.material))return;
    const geom=mesh.geometry;
    if(!geom.boundingBox)geom.computeBoundingBox();
    worldBounds.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
    if(!worldBounds.intersectsBox(box))return;
    const pos=geom.attributes.position,index=geom.index?.array;
    if(!index)return;
    // Reject complete connected components that cross the pick boundary.
    // This keeps the dash and column fixed and preserves every triangle.
    const root=new Int32Array(pos.count),outside=new Uint8Array(pos.count);
    const find=i=>{while(root[i]!==i){root[i]=root[root[i]];i=root[i];}return i;};
    for(let i=0;i<pos.count;i++)root[i]=i;
    for(let i=0;i<index.length;i+=3){
      const a=find(index[i]);
      root[find(index[i+1])]=a;root[find(index[i+2])]=a;
    }
    for(let i=0;i<pos.count;i++){
      p.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
      if(!box.containsPoint(p))outside[find(i)]=1;
    }
    const fixed=[],wheel=[];
    for(let i=0;i<index.length;i+=3){
      (outside[find(index[i])]?fixed:wheel).push(index[i],index[i+1],index[i+2]);
    }
    if(wheel.length)jobs.push({mesh,fixed,wheel});
  });
  for(const {mesh,fixed,wheel} of jobs){
    if(!fixed.length){parts.push(mesh);continue;}
    const geometry=new T.BufferGeometry();
    for(const [key,attr] of Object.entries(mesh.geometry.attributes))geometry.setAttribute(key,attr);
    geometry.setIndex(wheel);
    mesh.geometry.setIndex(fixed);
    const piece=new T.Mesh(geometry,mesh.material);
    piece.name='Steering trim '+mesh.name;
    piece.position.copy(mesh.position);piece.quaternion.copy(mesh.quaternion);piece.scale.copy(mesh.scale);
    mesh.parent.add(piece);
    parts.push(piece);
  }
  if(jobs.length)return new T.Vector3(...pivot);
}
