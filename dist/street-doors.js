import * as T from './vendor/three.module.js';

// Limits of front door shells in the body node's local frame (metres).
const cuts={
  range:[-.13,.9,.91],electric:[-.18,.97,.87],executive:[-.31,.96,.86],
  solstice:[-.67,.79,.84],hatch:[-.24,.87,.82],limousine:[-.02,1.3,.89],
  summit:[-.18,.96,.91],apex:[-.43,.87,.88],muscle:[-.71,.80,.86],
  'flat-six':[-.65,.71,.84],retro:[-.36,.74,.77],kestrel:[-.24,.91,.84]
};

// A material group may contain four windows, trim on both sides, or a
// complete body. Move only intact connected parts, sharing vertex buffers.
export function frontDoors(model,id){
  const cut=cuts[id],body=model.getObjectByName('Body');
  if(!cut||!body)return [];
  const [rear,front,edge]=cut;
  const doors=[1,-1].map(side=>{
    const hinge=new T.Group();
    hinge.position.set(side*edge,0,front-.1);
    return {hinge,side,front:true,swing:-side};
  });
  for(const mesh of [...body.children]){
    if(!mesh.isMesh||!mesh.geometry.index||! /^(Paint|Gap|Skin|Seal|Handle|Glass|Frit|Chrome|Mirror|Piano|Plastic|Speaker|Trim|Seat(?:_|$))/i.test(mesh.material.name))continue;
    const geo=mesh.geometry,pos=geo.attributes.position,idx=geo.index.array;
    const parent=Int32Array.from({length:pos.count},(_,j)=>j);
    const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
    for(let j=0;j<idx.length;j+=3){
      const a=find(idx[j]);parent[find(idx[j+1])]=a;parent[find(idx[j+2])]=a;
    }
    const bounds=new Map(),p=new T.Vector3();
    for(let i=0;i<pos.count;i++){
      const k=find(i);
      if(!bounds.has(k))bounds.set(k,new T.Box3());
      bounds.get(k).expandByPoint(p.fromBufferAttribute(pos,i));
    }
    const select=new Map();
    for(const [k,b] of bounds){
      const {min,max}=b;
      const side=min.x>.39?1:max.x<-.39?-1:0;
      const mid=(min.z+max.z)/2;
      if(!side||min.y<.18||min.z<rear-.045||max.z>front+.07||mid<rear+.026||mid>front-.075)continue;
      if(Math.max(Math.abs(min.x),Math.abs(max.x))<edge-(/^(Glass|Seal|Frit)/i.test(mesh.material.name)?.29:.19))continue;
      if(/^Seat/.test(mesh.material.name)&&Math.max(min.x,-max.x)<edge-.17)continue;
      select.set(k,side>0?1:2);
    }
    // The inner lining can span both doors. Split at the jambs and interpolate
    // vertex attributes so opening a door doesn't leave an opaque panel.
    if(/^Skin/.test(mesh.material.name)){
      const arrays=Object.entries(geo.attributes).map(([name,a])=>({name,a,data:Array.from({length:a.count*a.itemSize},(_,i)=>a.getComponent(Math.floor(i/a.itemSize),i%a.itemSize))}));
      const pieces=[[],[],[]];
      function cutAt(poly,z){
        const low=[],high=[];
        for(let i=0;i<poly.length;i++){
          const a=poly[i],b=poly[(i+1)%poly.length],A=arrays[0].data[a*3+2],B=arrays[0].data[b*3+2];
          if(A<=z)low.push(a);
          if(A>=z)high.push(a);
          if((A-z)*(B-z)>=0)continue;
          const t=(z-A)/(B-A),j=arrays[0].data.length/3;
          for(const {a:attr,data} of arrays)for(let k=0;k<attr.itemSize;k++){
            const u=data[a*attr.itemSize+k],v=data[b*attr.itemSize+k];data.push(u+(v-u)*t);
          }
          low.push(j);high.push(j);
        }
        return [low,high];
      }
      function emit(poly,i){for(let k=2;k<poly.length;k++)pieces[i].push(poly[0],poly[k-1],poly[k]);}
      arrays.sort((a,b)=>(b.name==='position')-(a.name==='position'));
      for(let j=0;j<idx.length;j+=3){
        const tri=[idx[j],idx[j+1],idx[j+2]],key=find(tri[0]),box=bounds.get(key);
        // Some trim is welded across the whole dashboard. Use the face
        // location for those seams instead of the bounds of both sides.
        const sign=pos.getX(tri[0])>0?1:-1;
        const lining=tri.every(i=>pos.getX(i)*sign>edge-.225&&pos.getY(i)<1.14);
        if(select.has(key)||!lining&&(Math.max(box.min.x,-box.max.x)<.42||box.min.y>1.04)){
          emit(tri,select.get(key)||0);continue;
        }
        const [back,rest]=cutAt(tri,rear),[panel,nose]=cutAt(rest,front-.1);
        emit(back,0);emit(nose,0);emit(panel,sign>0?1:2);
      }
      for(const {name,a,data} of arrays)geo.setAttribute(name,new T.BufferAttribute(new Float32Array(data),a.itemSize));
      addPieces(pieces);continue;
    }
    if(!select.size)continue;
    const groups=[[],[],[]];
    for(let j=0;j<idx.length;j+=3)groups[select.get(find(idx[j]))||0].push(idx[j],idx[j+1],idx[j+2]);
    addPieces(groups);
    function addPieces(groups){
    for(let j=1;j<=2;j++){
      if(!groups[j].length)continue;
      const g=new T.BufferGeometry();
      for(const [attr,a] of Object.entries(geo.attributes))g.setAttribute(attr,a);
      g.setIndex(groups[j]);
      const piece=new T.Mesh(g,mesh.material),h=doors[j-1].hinge;
      piece.name='Front door '+mesh.material.name;
      piece.position.copy(mesh.position).sub(h.position);
      piece.castShadow=mesh.castShadow;piece.receiveShadow=mesh.receiveShadow;
      h.add(piece);
    }
    geo.setIndex(groups[0]);
    }
  }
  for(const door of doors)body.add(door.hinge);
  return doors;
}
