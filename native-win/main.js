import {cars,tracks} from '../dist/data.js';
import {createVehicle} from '../dist/physics.js';
import {commercialTraffic} from '../dist/commercial-traffic.js';
import {generate} from './track.mjs';
import {sea} from './water.js';

const B=BABYLON, engine=new B.NativeEngine(),V=B.Vector3;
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
     if(o.instanceColor)mesh.thinInstanceSetBuffer('color',o.instanceColor.array,3,true);
   }
 });
}
async function model(scene,car,root){
 if(car.commercial){
   const a=commercialTraffic().find(x=>x.kind===car.commercial);
   const mesh=geometry(scene,car.name,a.position,Float32Array.from(a.normal,x=>x/127),a.index,Float32Array.from(a.color,x=>x/255));
   mesh.parent=root;mesh.material=new B.StandardMaterial('paint',scene);mesh.material.backFaceCulling=false;
   return;
 }
 const asset=await B.SceneLoader.ImportMeshAsync('','app:///assets/cars/',car.model+'.glb',scene);
 const body=asset.meshes[0];
 const bounds=body.getHierarchyBoundingVectors(true);
 const size=bounds.max.subtract(bounds.min);
 const scale=(car.importedLength??(car.model==='c44'?5.62:4.55))/size.z;
 if(!Number.isFinite(scale)||scale<=0)throw Error('Invalid vehicle dimensions');
 const mount=new B.TransformNode('mount',scene);mount.parent=root;body.parent=mount;
 mount.scaling.setAll(scale);
 mount.position.set(-(bounds.max.x+bounds.min.x)*scale*.5,-bounds.min.y*scale,-(bounds.max.z+bounds.min.z)*scale*.5);
 if(car.id==='lotus-77')root.rotation.y=Math.PI;
}
let current,loading=false,ci=0,ti=2,elapsed=0,acc=0,last=0;
async function start(){
 if(loading)return;
 loading=true;
 const car=cars[ci],track=tracks[ti];
 gtCaption('Grand Touring 1:1 | Loading '+track.name+' / '+car.name);
 const scene=new B.Scene(engine);
 try{
   scene.useRightHandedSystem=true;
   scene.clearColor=new B.Color4(.42,.69,.95,1);
   scene.fogMode=B.Scene.FOGMODE_LINEAR;scene.fogStart=130;scene.fogEnd=760;
   scene.fogColor=new B.Color3(.42,.69,.95);
   const camera=new B.FreeCamera('Chase',new V(0,3,-8),scene);
   camera.minZ=.12;camera.maxZ=2200;camera.fov=.98;
   const sky=new B.HemisphericLight('Sky',V.Up(),scene);
   sky.diffuse=new B.Color3(.66,.82,1);sky.groundColor=new B.Color3(.33,.28,.22);
   const sun=new B.DirectionalLight('Sun',new V(.55,-.85,-.35),scene);
   sun.diffuse=new B.Color3(1,.86,.64);sun.intensity=1.8;
   const {map,course,road}=generate(track);
   landscape(scene,map,road);
   const driver=new B.TransformNode('vehicle',scene),body=new B.TransformNode('body',scene);
   body.parent=driver;
   await model(scene,car,body);
   const water=track.id==='coast'?sea(B,scene):null;
   current?.scene.dispose();
   current={scene,camera,driver,vehicle:createVehicle(car,course),water,car,track};
   acc=0;last=-1;
 }catch(e){
   scene.dispose();console.error(String(e));gtCaption('GT 1:1 | '+String(e)+' | N next car');
 }finally{loading=false}
}
start();
engine.runRenderLoop(()=>{
 if(!loading){
   if(tap(78)){ci=(ci+1)%cars.length;start()}
   else if(tap(84)){ti=(ti+1)%tracks.length;start()}
 }
 if(!current)return;
 const {vehicle,camera,scene,driver,water,track,car}=current;
 const dt=Math.min(.1,engine.getDeltaTime()/1000);
 elapsed+=dt;
 if(tap(82))vehicle.reset();
 if(tap(80))vehicle.togglePark();
 const input={steer:Number(key(65)||key(37))-Number(key(68)||key(39)),throttle:Number(key(87)||key(38)),brake:Number(key(83)||key(40)),hand:key(32)};
 if(!loading)acc+=dt;
 while(acc>=1/120){vehicle.update(1/120,input,0,false,true);acc-=1/120}
 const s=vehicle.state,p=s.road,fx=Math.sin(s.yaw),fz=Math.cos(s.yaw);
 driver.position.set(s.x,p.y+.025,s.z);
 driver.rotation.set(-Math.atan(p.slope)+s.pitch,s.yaw,s.roll);
 const dist=car.commercial?16:7;
 camera.position.set(s.x-fx*dist,p.y+dist*(.39-p.slope),s.z-fz*dist);
 camera.setTarget(new V(s.x+fx*4,p.y+1.1+4*p.slope,s.z+fz*4));
 water?.setFloat('clock',elapsed);
 if(!loading&&elapsed-last>.25){
   gtCaption('GT 1:1 | '+track.name+' | '+car.name+' | '+Math.round(Math.abs(s.v)*2.237)+' mph | '+Math.round(engine.getFps())+' FPS | WASD drive   N car   T track   R reset');
   last=elapsed;
 }
 scene.render();
});
