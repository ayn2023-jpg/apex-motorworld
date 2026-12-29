import {placeModel} from './city-models.js';
import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';

const stock=new Map();
export function fixtures(room,roof,office=false){
  if(typeof document==='undefined')return;
  const {root,half:w,depth:d}=room;
  function prop(name,size,x,y,z,angle=0,hang=false){
    if(!stock.has(name))stock.set(name,new GLTFLoader().loadAsync(new URL('./assets/interiors/'+name+'.glb',import.meta.url).href)
      .then(({scene})=>{
        const bounds=new T.Box3().setFromObject(scene),c=bounds.getCenter(new T.Vector3()),e=bounds.getSize(new T.Vector3());
        scene.position.sub(c);
        scene.traverse(o=>{
          o.layers.set(6);
          if(!o.isMesh)return;
          const m=o.material;
          if(m.emissive&&/globe|filament|screen|glass/i.test(m.name)){
            m.emissive.setHex(hang?0xffda9a:0x1a6988);m.emissiveIntensity=hang?1.1:.44;
          }
        });
        return {scene,e};
      }).catch(e=>{console.warn('Mall fixture',name,e);return null;}));
    stock.get(name).then(result=>{
      if(!result||!root.parent)return;
      const {scene,e}=result,scale=size/Math.max(e.x,e.z,hang?e.y:0);
      const holder=new T.Group();holder.layers.set(6);
      holder.add(scene.clone(true));holder.scale.setScalar(scale);holder.rotation.y=angle;
      holder.position.set(x,y+(hang?-.5:.5)*e.y*scale,z);root.add(holder);
    });
  }
  if(office){
    for(const seat of room.seats){
      prop('computer_screen',.61,seat.x,.76,seat.z-1.17);
      prop('computer_keyboard',.46,seat.x,.76,seat.z-.82);
      prop('computer_mouse',.11,seat.x+.34,.76,seat.z-.82);
    }
    return;
  }
  for(const s of [-1,1]){
    for(let i=4;i<d-2;i+=7)prop('modern_ceiling_lamp_01',1.67,s*(w-6.9),roof-.18,-i,0,true);
    const x=s*(w-3.83);
    room.counters.push({x,z:-4.4,d:.96,w:4});
    prop('lightbulb_01',.36,x,3.04,-4.4,0,true);
    prop('computer_screen',.74,x,.97,-4.6,-s*Math.PI/2);
    prop('computer_keyboard',.51,x-s*.25,.97,-4.56,-s*Math.PI/2);
    prop('computer_mouse',.12,x-s*.25,.97,-4.17,-s*Math.PI/2);
    prop('classic_laptop',.68,x,.97,-3.12,-s*Math.PI/2);
    prop('prop_computer',.69,x,.97,-5.76,-s*Math.PI/2);
  }
}

export function concourse(room,n,levels,slab,beam,pane,own,box){
  const {half:w,depth:d,step:h,root}=room;
  const gap=Math.min(5,w*.21),front=-6,back=-d+9,span=front-back,mid=(back+front)*.5;
  const bridge=span>16&&room.layout.seed%3===0;
  const gold=0xb9874e,ivory=0xe6cfaf;
  const ramps=room.ramps=[];
  if(n===1)slab(-w,w,-d,0);
  else{
    room.void={gap,front,back,bridge:bridge?mid:null};
    if(bridge){
      slab(-gap,gap,mid-1.42,mid+1.42);
      for(const side of [-1,1]){
        pane(0,.54,mid+side*1.42,gap*2,1.08,.045);
        beam(0,1.1,mid+side*1.42,gap*2,.085,.09,gold);
      }
    }
    slab(-w,w,-4.65,0);slab(-w,-gap-1.92,-11.85,-4.65);
    slab(-gap-.36,w,front,-4.65);slab(-gap-.36,-gap,back,front);
    slab(-w,-gap-.36,back,-11.85);slab(gap,w,back,front);
    slab(-w,w,-d+7.94,back);slab(-w,-4.88,-d,-d+7.94);slab(-3.02,w,-d,-d+7.94);
    beam(0,-h*(n-1),mid,gap*2+4,.2,span+4,ivory);
    for(const s of [-1,1]){
      for(const side of bridge?[-1,1]:[0]){
        const length=bridge?span*.5-1.42:span,z=mid+side*(1.42+length*.5);
        pane(s*gap,.54,z,.046,1.08,length);
        beam(s*gap,1.1,z,.098,.085,length,gold);
      }
      pane(0,.54,mid+s*span/2,gap*2,1.08,.046);
      beam(0,1.1,mid+s*span/2,gap*2,.085,.098,gold);
      for(let j=1;j<Math.min(n,5);j++){
        const y=-j*h;
        beam(s*(gap+1.38),y-.13,mid,2.76,.26,span+5,ivory);
        beam(0,y-.13,mid+s*(span/2+1.25),gap*2,.26,2.5,ivory);
        beam(s*gap,y+.89,mid,.08,.09,span,gold);
        beam(s*gap,y-.08,mid,.08,.052,span,0xffdf93,0,true);
        if(j>1)beam(s*(gap+2.8),y+h*.5,mid,.12,h,span+5,0x876448);
        beam(0,y+h*.5,mid+s*(span/2+2.5),gap*2,h,.13,0x976e57);
      }
    }
  }
  const run=7.2,start=-4.65;
  // The upper gallery meets the comb plate without covering the moving treads.
  if(n<levels&&room.connects(1)){
    const end=start-run,outer=w-5.37;
    for(const side of [-1,1]){
      const edge=side>0?end:start;
      const length=edge-back;
      if(length<=0||outer<=gap)continue;
      const z=(back+edge)*.5;
      beam(side*(gap+outer)/2,h-.17,z,outer-gap,.32,length,ivory);
      pane(side*gap,h+.54,z,.047,1.08,length);
      beam(side*gap,h+1.1,z,.098,.085,length,gold);
      beam(side*gap,h-.14,z,.09,.05,length,0xffdea6,0,true);
    }
    beam(0,h-.17,back-1.5,outer*2,.32,3,ivory);
    if(bridge)beam(0,h-.17,mid,gap*2,.32,2.84,ivory);
  }
  const steel=own(new T.MeshStandardMaterial({color:0x535b62,roughness:.34,metalness:.47}));
  for(const s of [-1,1]){
    if(n+s<1||n+s>levels||!room.connects(s))continue;
    const x=s*(gap+1.14),z=start-run*.5,y=s*h*.5;
    const belt=own(new T.InstancedMesh(box,steel,27));belt.frustumCulled=false;root.add(belt);
    const model=placeModel(root,'escalator',x,z,run,Math.min(0,s*h),s<0?Math.PI:0,(group,size)=>{
      group.scale.set(1.72/size.x,(h+1.02)/size.y,run/size.z);
      const rail=group.getObjectByName('escalator_glass_balustrade');
      if(rail){
        rail.userData.glass=true;
        rail.userData.key=room.key+'/escalator/'+s;
        rail.visible=!room.broken.has(rail.userData.key);
        room.panes.push(rail);
      }
    });
    ramps.push({x,start,run,s,belt,model});
  }
  const obj=new T.Object3D();obj.scale.set(1.44,.17,.29);
  let clock=0;
  room.roll=dt=>{
    clock+=dt;
    for(const {x,s,belt} of ramps){
      for(let i=0;i<27;i++){
        const t=(i/27+clock/4.9)%1;
        obj.position.set(x,s*h*t-.08,start-run*t);obj.updateMatrix();belt.setMatrixAt(i,obj.matrix);
      }
      belt.instanceMatrix.needsUpdate=true;
    }
  };
  room.roll(0);
}
