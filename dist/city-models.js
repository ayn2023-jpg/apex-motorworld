import {slot} from './hudson-props.js';
import {stock as handheld} from './handheld-stock.js';
import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';

const loader=new GLTFLoader(),stock=new Map();
export async function settleModels(){
  await Promise.all([...stock.values()]);
}
const streetSites=new Set();
export function model(name){
  if(!stock.has(name)){
    const url=new URL('./assets/'+(name.startsWith('handheld/')?name:'city/'+name)+'.glb',import.meta.url);
    stock.set(name,loader.loadAsync(url.href).then(({scene})=>{
      if(name.startsWith('handheld/'))finishItem(scene,name);
      // Expose the dark walnut grain under the room's indirect lighting.
      if(name.startsWith('round_wooden_table_')){
        const finishes=new Set();
        scene.traverse(o=>{if(o.isMesh)for(const m of [].concat(o.material))finishes.add(m);});
        for(const m of finishes)m.color.multiplyScalar(name.endsWith('02')?3.1:2.1);
      }
      const bounds=new T.Box3().setFromObject(scene);
      const size=bounds.getSize(new T.Vector3());
      const center=bounds.getCenter(new T.Vector3());
      scene.position.sub(center);
      scene.position.y+=size.y/2;
      return {scene,size};
    }).catch(error=>{stock.delete(name);console.warn('City asset',name,error);return null;}));
  }
  return stock.get(name);
}

// Loaded once per asset. Instances share the immutable meshes and textures.
// Dimensions are measured before cloning. Work in room space so a rotated
// building doesn't enlarge bounds. Stacked objects may touch their support.
export function clearSpace(root,node,size,key,anchored=false){
  const boxes=root.userData.footprints??=[];
  const {x,y,z}=node.position,base=node.scale.x,angle=node.rotation.y;
  let seed=2166136261;
  for(const c of [key,node.name,x,z,y].join('/'))seed=Math.imul(seed^c.charCodeAt(0),16777619);
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)-.5;
  const yaw=angle+(anchored?0:rand()*.13),scale=base*(anchored?1:.975+rand()*.05);
  const pad=y>.1?.009:.035;
  for(let i=0;i<38;i++){
    const t=i*2.4,reach=i===0?0:Math.sqrt(i%19)*(y>.1?.021:.068);
    const a=i>18?angle:yaw,k=i>18?scale*.935:scale;
    const c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a));
    const w=(size.x*c+size.z*s)*k/2,d=(size.z*c+size.x*s)*k/2;
    const u=x+reach*Math.sin(t),v=z+reach*Math.cos(t),top=y+(node.userData.fitHeight||size.y*k);
    if(boxes.some(b=>!(b.support&&y>.1||b.y>.1&&/table|counter|desk$/.test(node.name))&&b.top>y+.006&&top>b.y+.006&&Math.abs(b.x-u)<b.w+w+pad&&Math.abs(b.z-v)<b.d+d+pad))continue;
    boxes.push({x:u,y,z:v,w,d,top,support:/table|counter|desk$/.test(node.name)});
    node.position.set(u,y,v);node.scale.setScalar(k);node.rotation.y=a;return true;
  }
  // Don't insert a fused decoration in a saturated bay.
  node.removeFromParent();return false;
}
export function placeModel(root,name,x,z,width,y=0,yaw=0,ready){
  if(typeof document==='undefined')return;
  const group=new T.Group();
  group.name=name;group.position.set(x,y,z);group.rotation.y=yaw;
  root.add(group);
  model(name).then(source=>{
    if(!source||!group.parent||root.userData.retired)return;
    const {scene,size}=source;
    const child=scene.clone(true);
    group.scale.setScalar(width/Math.max(size.x,size.z));
    group.add(child);
    group.traverse(o=>o.layers.mask=root.layers.mask);
    if(root.userData.floorKey&&!ready&&!clearSpace(root,group,size,root.userData.floorKey,/desk$|chair|table|counter|sofa|divider|blinds|board|lamp/i.test(name)))return;
    const height=group.userData.fitHeight;
    if(height>0&&size.y>0)group.scale.y=height/size.y;
    ready?.(group,size);group.userData.align?.();delete group.userData.align;
  });
  return group;
}

export function streetDetails(tile,data,parent,course){
  if(typeof document==='undefined'||data.leftHandTraffic)return;
  const size=data.meta.tileSize;
  const seed=Math.abs(tile.x*97+tile.z*17);
  const stock=['bench','fire-hydrant','mailbox','bike-rack','street-planter','cone','prop_bollard',
    'hot-dog-cart','detail_dumpster_closed','newspaper-stand','bus-stop-shelter','sign_no_parking','street-name-sign',
    'subway-station-entrance','scaffolding','street-light','taxi'];
  const widths=[1.8,.62,.7,1.7,1.1,.43,.31,2.35,2,2.6,4,.64,1.25,6.5,5.2,2.15,4.45];
  const existing=[];let placed=0;
  streetSites.add(existing);
  parent.addEventListener('removed',()=>streetSites.delete(existing));
  function nearby(x,z,k){
    for(const block of streetSites)for(const e of block)
      if((x-e.x)**2+(z-e.z)**2<(e.k===k?144:10.24))return true;
    return false;
  }
  for(let i=0;i<96&&placed<8;i++){
    const x=tile.x*size+6+(seed+i*37)%(size-12);
    const z=tile.z*size+6+(seed*3+i*61)%(size-12);
    if(data.getCell(x,z)!==3)continue;
    const k=(seed+i)%stock.length;
    if(nearby(x,z,k))continue;
    for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
      if(data.getCell(x+dx*2.1,z+dz*2.1)!==2)continue;
      const along=k===13||k===16;
      const reach=widths[k]*.5;
      const clear=[-1,0,1].every(sign=>[-1,1].every(side=>{
        const u=reach*sign,v=(along?reach*(k===13?.59:.46):.32)*side;
        return data.getCell(x+dz*u+dx*v,z-dx*u+dz*v)===3;
      }));
      if(!clear)continue;
      const y=data.getHeight(x,z),yaw=Math.atan2(dx,dz)+(along?Math.PI/2:0);
      existing.push({x,z,k});
      if(placed%2&&reach>.46){
        const role=['street','vendor','alley','tree','tools','transit','street'][(seed+i)%7];
        slot(parent,role,x,y,z,Math.min(1.54,2*reach),role==='tree'?4.5:1.65,yaw);
      }else placeModel(parent,stock[k],x,z,widths[k],y,yaw,(group,size)=>{
        if(!course?.addSolid||!parent.parent||![1,2,6,11,12,15,16].includes(k))return;
        const radius=k===16?0:k===1||k===2?.31:.16;
        // Use the pedestal, not the overhead arm, for post collisions.
        let px=x,pz=z;
        if(radius&&k>=11){
          const low=new T.Box3(),point=new T.Vector3();
          group.updateWorldMatrix(true,true);
          group.traverse(o=>{
            const p=o.geometry?.attributes.position;if(!p)return;
            for(let i=0;i<p.count;i++){
              point.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);
              if(point.y<y+.38)low.expandByPoint(point);
            }
          });
          if(!low.isEmpty()){low.getCenter(point);px=point.x;pz=point.z;}
        }
        const remove=course.addSolid({x:px,z:pz,y,yaw,radius,width:radius*2||size.x*group.scale.x,depth:radius*2||size.z*group.scale.z});
        parent.addEventListener('removed',remove);
      });
      if(!placed&&!nearby(x+dx*3.5,z+dz*3.5,-1)){
        const mx=x+dx*3.5,mz=z+dz*3.5;
        if(data.getCell(mx,mz)===2){existing.push({x:mx,z:mz,k:-1});placeModel(parent,'prop_manhole_cover',mx,mz,.68,data.getHeight(mx,mz)+.035);}
      }
      placed++;break;
    }
  }
}

// Dense downtown spawns can be miles from the first detailed tree.
// Use the same instancing and shadow variants as the streamed stands.
export async function prepareCanopy(){
  const group=new T.Group();
  if(typeof document==='undefined')return group;
  const materials=new Set();
  const trees=await Promise.all(['common_tree_1','pine_1'].map(model));
  for(const source of trees)source?.scene.traverse(o=>{
    if(!o.isMesh||materials.has(o.material))return;
    materials.add(o.material);
    const mesh=new T.InstancedMesh(o.geometry,o.material,1);
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.frustumCulled=false;
    group.add(mesh);
  });
  return group;
}

export function treeStand(group,positions,parts){
  if(typeof document==='undefined')return;
  const batches=new Map();
  positions.forEach((p,i)=>{
    const k=Math.abs(Math.floor(p.x*7+p.z*13))%10;
    const name=(k<5?'common_tree_':'pine_')+(k%5+1);
    if(!batches.has(name))batches.set(name,[]);
    batches.get(name).push([p,i]);
  });
  for(const [name,rows] of batches)model(name).then(source=>{
    if(!source||group.userData.retired)return;
    const {scene,size}=source;
    scene.updateMatrixWorld(true);
    scene.traverse(o=>{
      if(!o.isMesh)return;
      const mesh=new T.InstancedMesh(o.geometry,o.material,rows.length);
      mesh.userData.cityTree=true;
      mesh.castShadow=mesh.receiveShadow=true;
      const t=new T.Object3D(),hidden=new T.Matrix4().makeScale(0,0,0);
      rows.forEach(([p,i],j)=>{
        t.position.set(p.x,p.y,p.z);t.rotation.y=p.x+p.z;
        t.scale.setScalar(p.height/size.y);t.updateMatrix();
        mesh.setMatrixAt(j,p.broken?hidden:t.matrix.multiply(o.matrixWorld));
        parts[i].push([mesh,j]);
      });
      group.add(mesh);
    });
    for(const [,i] of rows){
      for(const [mesh,j] of parts[i].splice(0,4)){
        mesh.setMatrixAt(j,new T.Matrix4().makeScale(0,0,0));
        mesh.instanceMatrix.needsUpdate=true;
      }
    }
  });
}

// Keep authored materials. The bare CC0 scans and subdivision meshes need a finish.
function finishItem(scene,key){
  const metal=/spanner|trowel|plier|clamp|whisk|tin_|hammer|spatula|tray|shaker|paddle|cutler|key_|iron|opener|steel|roller|screwdriver/.test(key);
  const glass=/glass_|goblet|flask|glass$|reed_diffuser/.test(key);
  const palette=[0x94503b,0x687981,0x46695b,0xb08f68,0x334968,0x9d825c,0xddd1b6];
  scene.traverse(o=>{
    if(!o.isMesh||o.material.map||o.geometry.attributes.color||!/^($|DefaultMaterial|basic|Material$)/i.test(o.material.name))return;
    const m=o.material;
    m.color.set(metal?0xb0b7bd:glass?0xabced3:palette[hashItem(key)%palette.length]);
    m.metalness=metal?.81:.04;
    m.roughness=metal?.3:glass?.13:.54;
    if(glass){m.transparent=true;m.opacity=.53;m.depthWrite=false;}
  });
}
function hashItem(s){
  let h=2166136261;
  for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);
  return h>>>0;
}
export function tabletop(room,root,category,seed,x,z,y,maxSize=.27){
  if(typeof document==='undefined')return;
  const pool=handheld[category]||handheld.shop;
  const index=hashItem(seed+'@'+x+','+z);
  const key=pool[index%pool.length];
  const size=Math.min(maxSize,/dice|usb|lipstick|key_|earring|pin_|coin|stamp|cork|ring|clip/.test(key)?.079:
    /cup|apple|glass|phone|padlock|mouse|can_|egg|lemon|onion|salt|mug|pencil|sponge|pill|jar|pen_|soap|chill|watch/.test(key)?.148:.39);
  const item={x,z,type:key,h:.12};
  item.node=placeModel(root,'handheld/'+key,x,z,size,y,(index%17-8)*.046,(g,bounds)=>{
    g.scale.setScalar(size/Math.max(bounds.x,bounds.y,bounds.z));
    item.h=bounds.y*g.scale.y;
  });
  room.portables.push(item);return item;
}
