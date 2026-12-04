import * as THREE from './vendor/three.module.js';
import {splitMeshSides} from './model-surfaces.js';

export function makeMirrors(body,interior,driver,size,scale,{rear:includeRear=true}={}){
  const entries=[],surfaces=[],point=new THREE.Vector3();
  const target=()=>new THREE.WebGLRenderTarget(224,96,{depthBuffer:true});
  const compose=surface=>new THREE.MeshBasicMaterial({map:surface.texture,toneMapped:false,side:THREE.DoubleSide});
  function addEntry(middle,aspect,aim,texture){
    entries.push({middle:middle.multiply(scale),aim,target:texture,camera:new THREE.PerspectiveCamera(49,aspect,.24,465)});
  }
  interior.updateMatrixWorld(true);
  let rearCase=null;
  interior.traverse(mesh=>{
    if(!mesh.isMesh)return;
    if(mesh.material?.name==='Mirror_Case')rearCase=mesh;
    if(!/^mirror(?:_glass)?$/i.test(mesh.material?.name??''))return;
    const sides=splitMeshSides(mesh),position=mesh.geometry.getAttribute('position');
    if(!sides)return;
    const bounds=[new THREE.Box3(),new THREE.Box3()];
    for(let i=0;i<position.count;i++)bounds[sides[i]].expandByPoint(point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld));
    const materials=[mesh.material,mesh.material],uv=new Float32Array(position.count*2);
    for(let j=0;j<2;j++){
      if(bounds[j].isEmpty())continue;
      const center=bounds[j].getCenter(new THREE.Vector3()),dimensions=bounds[j].getSize(new THREE.Vector3());
      if(Math.abs(center.x)<size.width*.27||dimensions.y<.008)continue;
      const texture=target();materials[j]=compose(texture);
      addEntry(center,Math.max(1,dimensions.x/dimensions.y),j===0?.235:-.235,texture);
    }
    if(materials.every(m=>m===mesh.material))return;
    for(let i=0;i<position.count;i++){
      point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
      const b=bounds[sides[i]];
      uv[i*2]=(point.x-b.min.x)/Math.max(.001,b.max.x-b.min.x);
      uv[i*2+1]=(point.y-b.min.y)/Math.max(.001,b.max.y-b.min.y);
    }
    const originalUV=mesh.geometry.getAttribute('uv'),reflectionUV=new THREE.BufferAttribute(uv,2);
    surfaces.push({mesh,materials,original:mesh.material,originalUV,reflectionUV});
  });
  let rearGlass=null;
  if(includeRear){
  const rear=new THREE.Box3();
  if(rearCase)rear.setFromObject(rearCase);
  const hasRear=!rear.isEmpty(),rearPoint=hasRear?rear.getCenter(new THREE.Vector3()):
    new THREE.Vector3(driver.x*.55,Math.min(size.height*.89,driver.y+.22),driver.z+.67);
  const dimensions=hasRear?rear.getSize(new THREE.Vector3()):new THREE.Vector3(.25,.061,0);
  rearPoint.z=hasRear?rear.min.z-.002:rearPoint.z;
  const rearTarget=target(),rearGeometry=new THREE.PlaneGeometry(dimensions.x*.91,dimensions.y*.87);
  rearGlass=new THREE.Mesh(rearGeometry,compose(rearTarget));
  rearGlass.rotation.y=Math.PI;rearGlass.position.copy(rearPoint);rearGlass.visible=false;
  const uvs=rearGeometry.attributes.uv;
  for(let i=0;i<uvs.count;i++)uvs.setX(i,1-uvs.getX(i));
  interior.add(rearGlass);addEntry(rearPoint.clone(),dimensions.x/Math.max(.01,dimensions.y),0,rearTarget);
  }
  const look=new THREE.Vector3(),eye=new THREE.Vector3(),viewport=new THREE.Vector4();
  let next=0,cursor=0,active=false;
  function visible(value){
    if(active===value)return;
    active=value;next=0;if(rearGlass)rearGlass.visible=value;
    for(const {mesh,materials,original,originalUV,reflectionUV} of surfaces){
      mesh.material=value?materials:original;
      const uv=value?reflectionUV:originalUV;
      if(uv)mesh.geometry.setAttribute('uv',uv);else mesh.geometry.deleteAttribute('uv');
    }
  }
  function render(renderer,scene,root,time,speed){
    if(!active||!entries.length||time<next)return;
    const {middle,camera,target,aim}=entries[cursor++%entries.length];
    next=time+(speed>13?.11:.19);
    body.localToWorld(eye.copy(middle));
    body.localToWorld(look.copy(middle).add(point.set(aim*14,-.36,-14)));
    camera.position.copy(eye);camera.lookAt(look);
    const oldTarget=renderer.getRenderTarget(),oldVisible=root.visible;
    renderer.getViewport(viewport);
    const oldShadow=renderer.shadowMap.needsUpdate;
    try{
      root.visible=false;renderer.shadowMap.needsUpdate=false;
      renderer.setRenderTarget(target);renderer.render(scene,camera);
    }finally{
      root.visible=oldVisible;renderer.setRenderTarget(oldTarget);
      renderer.setViewport(viewport);renderer.shadowMap.needsUpdate=oldShadow;
    }
  }
  return {visible,render,dispose(){
    for(const {target} of entries)target.dispose();
    for(const {materials,original} of surfaces)for(const m of materials)if(m!==original)m.dispose();
  }};
}
