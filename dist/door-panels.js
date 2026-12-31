import * as T from './vendor/three.module.js';

// Body coordinates in metres. Lower sill, belt, roof and taper are measured
// separately so the front edge follows the windscreen above the belt line.
//                rear, front, inner edge, sill, belt, roof, rake
const limits={
  vesper:[-.79,.62,.69,.26,.77,1.19,.68],
  'apex-van':[.49,1.66,.654,.36,1.1,1.81,.28],
  'bentley-mulliner':[-.82,.69,.693,.32,.91,1.32,.65],
  'mercedes-eqs':[-.31,.89,.69,.29,.98,1.47,.74],
  'mercedes-amg-gt':[-.94,.36,.69,.22,.84,1.23,.68],
  mustang:[-.83,.66,.64,.25,.84,1.27,.58],
  'nissan-titan':[.15,1.26,.655,.50,1.22,1.76,.5],
  'toyota-supra':[-.88,.45,.66,.24,.79,1.18,.65],
  'delivery-truck':[1.29,2.67,.79,1.03,1.8,2.74,.22],
  semi:[6.78,8.04,.90,1.28,2.41,3.32,.08],
  'city-bus':[3.95,5.15,1.01,.48,1.85,3.13,.06]
};

export function panelDoors(body,source,id){
  if(!limits[id])return [];
  const [rear,front,inner,sill,belt,roof,rake]=limits[id];
  const doors=[1,-1].map(side=>{
    const hinge=new T.Group();
    hinge.position.set(side*(inner+.14),0,front);
    return {side,front:true,hinge,handle:new T.Vector3(side*.045,Math.min(1.58,belt-.09),-(front-rear)*.81),swing:-side,seatY:id==='semi'?2.58:id==='city-bus'?2.18:id==='delivery-truck'?2.06:id==='nissan-titan'?1.55:1,entryZ:(rear+front)/2};
  });
  source.updateWorldMatrix(true,true);
  const inv=body.matrixWorld.clone().invert();
  source.traverse(mesh=>{
    if(!mesh.isMesh||mesh.isSkinnedMesh||Array.isArray(mesh.material)||!mesh.visible)return;
    const g=mesh.geometry,attrs=Object.entries(g.attributes),p=g.attributes.position,ix=g.index?.array;
    if(!p||!attrs.length)return;
    const matrix=inv.clone().multiply(mesh.matrixWorld);
    if(!g.boundingBox)g.computeBoundingBox();
    const box=g.boundingBox.clone().applyMatrix4(matrix);
    if(box.max.z<rear||box.min.z>front||box.max.y<sill||box.min.y>roof||Math.max(box.max.x,-box.min.x)<inner-.045)return;
    const count=p.count,world=new Float32Array(count*3),v=new T.Vector3();
    for(let i=0;i<count;i++)v.fromBufferAttribute(p,i).applyMatrix4(matrix).toArray(world,i*3);
    const index=[],batches=[[],[],[]],cuts=[];
    const planes=[(x,y,z)=>z-rear,(x,y,z)=>front-z,(x,y,z)=>front-z-rake*(y-belt),
      (x,y)=>y-sill,(x,y)=>roof-y,(x,y)=>x-inner+.09*(y-belt),x=>x-inner+.045];
    function append(poly,group){
      for(let i=2;i<poly.length;i++)batches[group].push(poly[0],poly[i-1],poly[i]);
    }
    // Split only triangles on a seam. Keep untouched vertices indexed.
    function partition(poly,side){
      for(const plane of planes){
        const a=[],b=[];
        const signed=i=>{const xyz=i<count?world:cuts[i-count].xyz,k=i<count?i*3:0;
          return plane(xyz[k]*side,xyz[k+1],xyz[k+2]);};
        for(let k=0;k<poly.length;k++){
          const i=poly[k],j=poly[(k+1)%poly.length],u=signed(i),w=signed(j);
          (u>=0?a:b).push(i);
          if((u>=0)===(w>=0))continue;
          const t=u/(u-w),xyz=[];
          for(let h=0;h<3;h++){
            const x=i<count?world[3*i+h]:cuts[i-count].xyz[h],y=j<count?world[3*j+h]:cuts[j-count].xyz[h];
            xyz.push(x+(y-x)*t);
          }
          const idx=count+cuts.length;cuts.push({i,j,t,xyz});a.push(idx);b.push(idx);
        }
        append(b,0);poly=a;
        if(poly.length<3)return;
      }
      append(poly,side>0?1:2);
    }
    for(let k=0;k<(ix?.length??count);k+=3){
      const a=ix?.[k]??k,b=ix?.[k+1]??k+1,c=ix?.[k+2]??k+2;
      const A=3*a,B=3*b,C=3*c;
      const side=world[A]+world[B]+world[C]>0?1:-1;
      if(Math.max(world[A]*side,world[B]*side,world[C]*side)<inner-.045||
         Math.max(world[A+2],world[B+2],world[C+2])<rear||Math.min(world[A+2],world[B+2],world[C+2])>front||
         Math.max(world[A+1],world[B+1],world[C+1])<sill||Math.min(world[A+1],world[B+1],world[C+1])>roof){
        index.push(a,b,c);continue;
      }
      partition([a,b,c],side);
    }
    if(!batches[1].length&&!batches[2].length)return;
    const stationary=new T.BufferGeometry();
    for(const [name,attr] of attrs){
      const n=attr.itemSize,out=new Float32Array((count+cuts.length)*n);
      for(let k=0;k<count;k++)for(let h=0;h<n;h++)out[k*n+h]=attr.getComponent(k,h);
      cuts.forEach(({i,j,t},k)=>{
        for(let h=0;h<n;h++)out[(count+k)*n+h]=out[i*n+h]*(1-t)+out[j*n+h]*t;
      });
      stationary.setAttribute(name,new T.BufferAttribute(out,n));
    }
    stationary.setIndex(index.concat(batches[0]));mesh.geometry=stationary;
    for(const [i,door] of doors.entries()){
      if(!batches[i+1].length)continue;
      const geo=new T.BufferGeometry();
      for(const [name,attr] of Object.entries(stationary.attributes))geo.setAttribute(name,attr);
      geo.setIndex(batches[i+1]);
      const panel=new T.Mesh(geo,mesh.material);
      panel.name=/glass|window/i.test(mesh.material.name+' '+mesh.name)?'Front door Glass':'Door · '+mesh.name;
      panel.matrixAutoUpdate=false;
      panel.matrix.makeTranslation(-door.hinge.position.x,0,-front).multiply(matrix);
      panel.castShadow=mesh.castShadow;panel.receiveShadow=mesh.receiveShadow;
      door.hinge.add(panel);
    }
  });
  for(const d of doors)body.add(d.hinge);
  return doors;
}
