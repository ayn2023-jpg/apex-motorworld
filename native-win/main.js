import {splitFormula} from './formula.js';
import {openMap} from './world.js';
const [kind,place,carIndex,traffic,weather,resolution]=(globalThis.gtConfig||'').split('|');
const cfg=kind?{kind,place,car:Number(carIndex),traffic,weather}:globalThis.gtSession??{kind:'world',place:'0',car:0,traffic:'normal',weather:'Dynamic'};
import {cars,tracks} from '../dist/data.js';
import {createVehicle} from '../dist/physics.js';
import {commercialTraffic} from '../dist/commercial-traffic.js';
import {generate} from './track.mjs';
import {sea} from './water.js';

const B=BABYLON, engine=new B.NativeEngine(),V=B.Vector3;
if(Number(resolution)>0)engine.setHardwareScalingLevel(Math.max(1,engine.getRenderHeight()/Number(resolution)));
const key=globalThis.gtKey,down=new Set();
function tap(k){
 if(!key(k)){down.delete(k);return false}
 if(down.has(k))return false;
 down.add(k);return true;
}
function geometry(scene,name,position,normal,index,color){
 const mesh=new B.Mesh(name,scene),d=new B.VertexData();
 d.positions=position;d.normals=normal;
 d.indices=index??Uint32Array.from({length:position.length/3},(_,i)=>i);
 if(color){
   d.colors=new Float32Array(position.length/3*4);
   for(let i=0,j=0;i<position.length;i+=3,j+=4){
     d.colors[j]=color[i];d.colors[j+1]=color[i+1];d.colors[j+2]=color[i+2];d.colors[j+3]=1;
   }
 }
 d.applyToMesh(mesh);return mesh;
}
function landscape(scene,map,road){
 map.traverse(o=>{
   if(!o.isMesh)return;
   const a=o.geometry.attributes,m=o.material;
   const mesh=geometry(scene,'track',a.position.array,a.normal?.array,o.geometry.index?.array,a.color?.array);
   const mat=mesh.material=new B.StandardMaterial('surface',scene);
   mat.diffuseColor=m===road?new B.Color3(.082,.087,.099):new B.Color3(m.color.r,m.color.g,m.color.b);
   mat.specularColor=B.Color3.Black();mat.backFaceCulling=false;mat.twoSidedLighting=true;
   if(o.isInstancedMesh){
     mesh.thinInstanceSetBuffer('matrix',o.instanceMatrix.array,16,true);
     if(o.instanceColor){
       const rgba=new Float32Array(o.count*4).fill(1);
       for(let i=0;i<o.count;i++)rgba.set(o.instanceColor.array.subarray(i*3,i*3+3),i*4);
       mesh.thinInstanceSetBuffer('color',rgba,4,true);
     }
   }
 });
}
// Some GLBs share a vertex buffer between body and wheels. Only referenced
// vertices describe a wheel's actual axle, even if the bounds cover the car.
function wheelBounds(node){
 const min=new V(Infinity,Infinity,Infinity),max=new V(-Infinity,-Infinity,-Infinity),p=new V();
 for(const m of [node,...node.getChildMeshes()]){
   const v=m.getVerticesData?.('position');if(!v)continue;
   const matrix=m.computeWorldMatrix(true),idx=m.getIndices();
   for(let k=0;k<(idx?.length||v.length/3);k++){
     const i=(idx?.length?idx[k]:k)*3;
     V.TransformCoordinatesFromFloatsToRef(v[i],v[i+1],v[i+2],matrix,p);
     min.minimizeInPlace(p);max.maximizeInPlace(p);
   }
 }
 return {min,max};
}
async function model(scene,car,root,wheels){
 if(car.commercial){
   const a=commercialTraffic({separateWheels:true}).find(x=>x.kind===car.commercial);
   const mesh=geometry(scene,car.name,a.position,Float32Array.from(a.normal,x=>x/127),a.index,Float32Array.from(a.color,x=>x/255));
   mesh.parent=root;mesh.material=new B.StandardMaterial('paint',scene);mesh.material.backFaceCulling=false;
   for(const z of a.axles)for(const side of [-1,1]){
     const pivot=new B.TransformNode('hub',scene);pivot.parent=root;pivot.position.set(side*(a.size[0]/2-.08),a.radius,z);
     const spin=new B.TransformNode('spin',scene);spin.parent=pivot;
     const wheel=B.MeshBuilder.CreateCylinder('tire',{height:.29,diameter:2*a.radius},scene);wheel.parent=spin;wheel.rotation.z=Math.PI/2;
     wheel.material=new B.StandardMaterial('rubber',scene);wheel.material.diffuseColor=B.Color3.FromHexString('#16181d');
     const spoke=B.MeshBuilder.CreateBox('hub',{width:.3,height:.12,depth:a.radius*1.3},scene);spoke.parent=spin;
     wheels.push({pivot,spin,radius:a.radius,front:z===a.axles[0]});
   }
   return;
 }
 const asset=await B.SceneLoader.ImportMeshAsync('','app:///assets/cars/',car.model+'.glb',scene);
 const body=asset.meshes[0];
 for(const node of body.getDescendants()){
   if((car.id==='nissan-titan'&&/^Cube_Cube[._]?001$/i.test(node.name))||
      (car.id==='toyota-supra'&&/^Plane[._]?028$/i.test(node.name)))node.dispose();
   else if(/(?:^|_)Controller(?:_|$)/i.test(node.name))node.setEnabled(false);
 }
 const bounds=body.getHierarchyBoundingVectors(true);
 const size=bounds.max.subtract(bounds.min);
 const scale=(car.importedLength??(car.model==='c44'?5.62:4.55))/size.z;
 if(!Number.isFinite(scale)||scale<=0)throw Error('Invalid vehicle dimensions');
 const mount=new B.TransformNode('mount',scene);mount.parent=root;body.parent=mount;
 mount.scaling.setAll(scale);
 mount.position.set(-(bounds.max.x+bounds.min.x)*scale*.5,-bounds.min.y*scale,-(bounds.max.z+bounds.min.z)*scale*.5);
 if(car.id==='lotus-77')root.rotation.y=Math.PI;
 if(car.model==='c44')splitFormula(B,scene,root);
 root.computeWorldMatrix(true);
 for(const obj of root.getDescendants())obj.computeWorldMatrix(true);
 for(const node of root.getDescendants().filter(n=>/Wheel_(FL|FR|RL|RR)$/i.test(n.name))){
   const box=wheelBounds(node);
   if(!Number.isFinite(box.min.y+box.max.y))continue;
   const pivot=new B.TransformNode('hub',scene);
   pivot.position.copyFrom(box.min.add(box.max).scale(.5));
   pivot.setParent(root);
   pivot.rotationQuaternion=null;pivot.rotation.setAll(0);
   const spin=new B.TransformNode('rotation',scene);spin.parent=pivot;
   node.setParent(spin);
   wheels.push({pivot,spin,front:/_F[LR]$/i.test(node.name)!==(car.id==='lotus-77'),radius:car.model==='c44'?car.radius:Math.max(.18,(box.max.y-box.min.y)/2)});
 }
}
let current,loading=false,ci=cfg.car,ti=cfg.kind==='track'?Number(cfg.place):2,elapsed=0,acc=0,last=0;
async function start(){
 if(loading)return;
 loading=true;
 const car=cars[ci];
 gtCaption('Grand Touring 1:1 | Loading '+car.name);
 const scene=new B.Scene(engine);
 try{
   scene.useRightHandedSystem=true;
   scene.clearColor=new B.Color4(.42,.69,.95,1);
   scene.fogMode=B.Scene.FOGMODE_LINEAR;scene.fogStart=155;scene.fogEnd=760;
   scene.fogColor=new B.Color3(.42,.69,.95);
   const camera=new B.FreeCamera('Chase',new V(0,3,-8),scene);
   camera.minZ=.12;camera.maxZ=3000;camera.fov=.98;
   const sky=new B.HemisphericLight('Sky',V.Up(),scene);
   sky.diffuse=new B.Color3(.66,.82,1);sky.groundColor=new B.Color3(.33,.28,.22);
   const sun=new B.DirectionalLight('Sun',new V(.55,-.85,-.35),scene);
   sun.diffuse=new B.Color3(1,.86,.64);sun.intensity=cfg.weather==='Overcast'?1:1.8;
   const driver=new B.TransformNode('vehicle',scene),body=new B.TransformNode('body',scene),wheels=[];
   body.parent=driver;
   await model(scene,car,body,wheels);
   const world=cfg.kind==='track'?null:await openMap(scene,cfg,geometry,driver,car);
   const track=world?{name:world.course.spawn().name}:tracks[ti];
   let course=world?.course;
   if(!world){const gen=generate(track);course=gen.course;landscape(scene,gen.map,gen.road)}
   const water=track.id==='coast'?sea(B,scene):null;
   current?.scene.dispose();
   current={scene,camera,driver,vehicle:createVehicle(car,course,world?.proxy),water,car,track,wheels,world,cam:0};
   acc=0;last=-1;
 }catch(e){
   scene.dispose();console.error(String(e));gtCaption('GT 1:1 | '+String(e)+' | F5 retry');
 }finally{loading=false}
}
async function fly(game){
 if(!game.world||loading)return;
 if(game.flight){game.flight=null;game.plane.setEnabled(false);game.driver.setEnabled(true);return}
 loading=true;
 try{
   if(!game.plane){
     const asset=await B.SceneLoader.ImportMeshAsync('','app:///assets/aircraft/','airliner.glb',game.scene);
     const m=asset.meshes[0],bounds=m.getHierarchyBoundingVectors(true),size=bounds.max.subtract(bounds.min);
     const root=new B.TransformNode('plane',game.scene);
     const scale=70/Math.max(size.z,size.x);
     m.parent=root;m.scaling.scaleInPlace(scale);m.position.copyFrom(bounds.min.add(bounds.max).scale(-scale*.5));
     game.plane=root;
   }
   game.plane.setEnabled(true);game.driver.setEnabled(false);
   game.flight=game.world.flight(game.vehicle.state);
 }catch(e){console.error(String(e))}
 finally{loading=false}
}
start();
engine.runRenderLoop(()=>{
 if(!loading){
   if(tap(78)){ci=(ci+1)%cars.length;start()}
   else if(tap(84)){cfg.kind='track';ti=(ti+1)%tracks.length;start()}
   else if(current&&!current.world?.walk?.person&&tap(71))fly(current);
 }
 if(!current)return;
 const {vehicle,camera,scene,driver,water,track,car,world,wheels,flight,plane}=current;
 const dt=Math.min(.1,engine.getDeltaTime()/1000);
 elapsed+=dt;
 if(!world?.walk?.person&&tap(82))(flight||vehicle).reset();
 if(tap(80)&&!flight)vehicle.togglePark();
 if(tap(67))current.cam=1-current.cam;
 if(tap(76)&&flight)flight.toggleGear();
 if(flight&&tap(70))flight.changeFlaps(1);
 if(tap(86)&&flight)flight.changeFlaps(-1);
 const input=flight?{pitch:+key(40)-key(38),roll:+key(37)-key(39),rudder:+key(65)-key(68),throttle:+key(87)-key(83),brake:+key(32)}:
 {steer:Number(key(65)||key(37))-Number(key(68)||key(39)),throttle:Number(key(87)||key(38)),brake:Number(key(83)||key(40)),hand:key(32)};
 const wet=cfg.weather==='Dynamic'?.25*(1-Math.cos(elapsed*.018)):cfg.weather==='Overcast'?.3:0;
 if(!loading)acc+=dt;
 while(acc>=1/120){
   if(flight)flight.update(1/120,input);
   else{world?.step(1/120,vehicle.state,elapsed-acc,wet);vehicle.update(1/120,world?.walk?.person?{steer:0,throttle:0,brake:0,hand:true}:input,wet,false,true)}
   acc-=1/120;
 }
 const s=(flight||vehicle).state,p=s.road,fx=Math.sin(s.yaw),fz=Math.cos(s.yaw);
 const x=s.x-(world?.ox??0),z=s.z-(world?.oz??0);
 world?.update(world.walk?.person?.x!==undefined?world.walk.person:s,elapsed);
 world?.finish?.update(elapsed,wet);
 const walking=!flight&&world?.walk?.update(s,dt,tap,camera);
 if(flight){
   camera.minZ=1.2;plane.position.set(x,s.y,z);plane.rotation.set(-s.pitch,s.yaw,s.bank);
   const d=current.cam?52:100;
   camera.position.set(x-fx*d,s.y+22,z-fz*d);
   camera.setTarget(new V(x,s.y+4,z));scene.fogEnd=2350;
 }else{
   camera.minZ=.12;scene.fogEnd=760-220*wet;
   const slope=world?(p.slopeX||0)*fx+(p.slopeZ||0)*fz:p.slope;
   const bank=world?(p.slopeX||0)*fz-(p.slopeZ||0)*fx:p.bank;
   driver.position.set(x,p.y+.025,z);driver.rotation.set(-Math.atan(slope)+s.pitch,s.yaw,s.roll+Math.atan(bank||0));
   for(const w of wheels){w.spin.rotation.x+=s.v*dt/w.radius;if(w.front)w.pivot.rotation.y=s.steer}
   const dist=(car.commercial?16:7)*(current.cam?1.65:1);
   if(!walking)camera.position.set(x-fx*dist,p.y+dist*(.39-slope),z-fz*dist);
   if(!walking)camera.setTarget(new V(x+fx*4,p.y+1.1+4*slope,z+fz*4));
 }
 water?.setFloat('clock',elapsed);
 if(!loading&&elapsed-last>.25){
   gtCaption(walking?'GT 1:1 | '+walking:'GT 1:1 | '+(world?.walk?'F / X walk | ':'')+track.name+' | '+(flight?'Flight '+Math.round(s.y)+' m':car.name)+' | '+Math.round(Math.abs(s.v)*2.237)+' mph | '+Math.round(engine.getFps())+' FPS | '+(world?'G flight | ':'')+'C view | R reset | Esc menu');
   last=elapsed;
 }
 scene.render();
});
