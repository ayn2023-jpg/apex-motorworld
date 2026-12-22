// The C44 groups wheel and body faces together. Preserve each triangle and UV.
export function splitFormula(B,scene,root){
 const parts=[[-1.48,2.5,'FR'],[1.48,2.5,'FL'],[-1.44,-3.66,'RR'],[1.44,-3.66,'RL']];
 const hubs=new Map();
 for(const source of root.getChildMeshes().filter(m=>/^model_(9|10)$/.test(m.name))){
   const pos=source.getVerticesData('position'),idx=source.getIndices(),groups=[[],[],[],[],[]];
   for(let i=0;i<idx.length;i+=3){
     const a=idx[i]*3,b=idx[i+1]*3,c=idx[i+2]*3;
     const x=(pos[a]+pos[b]+pos[c])/3,z=(pos[a+2]+pos[b+2]+pos[c+2])/3;
     const k=parts.findIndex(([px,pz])=>x*Math.sign(px)>1.02&&Math.abs(z-pz)<.87);
     groups[k<0?4:k].push(idx[i],idx[i+1],idx[i+2]);
   }
   for(let j=0;j<5;j++){
     if(!groups[j].length)continue;
     const item=source.clone('C44 part',source.parent,true);
     item.makeGeometryUnique();
     item.setIndices(new Uint32Array(groups[j]));
     if(j===4)continue;
     const [x,z,name]=parts[j];
     if(!hubs.has(name)){
       const h=new B.TransformNode('Wheel_'+name,scene);
       h.parent=source.parent;h.position.set(x,-.263,z);hubs.set(name,h);
     }
     item.setParent(hubs.get(name));
   }
   source.dispose();
 }
}
