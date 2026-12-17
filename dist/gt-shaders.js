import {MeshBasicMaterial,MeshStandardMaterial} from './vendor/three.module.js';

export async function compileWorld(renderer,scene,camera){
  const previous=renderer.debug.onShaderError;
  const affected=new Map();
  scene.traverse(object=>{
    const material=object.material;
    if(material&&(material.isShaderMaterial||Object.hasOwn(material,'onBeforeCompile')))affected.set(object,material);
  });
  let failed=false;
  renderer.debug.onShaderError=(gl,program,vertex,fragment)=>{
    failed=true;
    console.warn('GT1:1 shader fallback',gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment));
  };
  let timeout;
  try{
    const ready=await Promise.race([renderer.compileAsync(scene,camera).then(()=>true),
      new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),3750);})]);
    if(ready)for(const program of renderer.info.programs??[])program.getUniforms();
  }catch(error){
    failed=true;console.warn('GT1:1 shader precompile did not complete',error);
  }finally{
    clearTimeout(timeout);
    renderer.debug.onShaderError=previous;
  }
  if(failed){
    const fallback=new Map();
    for(const [object,material] of affected){
      if(!fallback.has(material)){
        const replacement=material.isShaderMaterial&&!material.transparent?
          new MeshBasicMaterial({color:0x7391a6,side:material.side,depthWrite:false}):
          new MeshStandardMaterial({color:material.color??0x21677d,roughness:material.roughness??.76,
            side:material.side,transparent:material.transparent,opacity:material.transparent?.76:1,
            depthWrite:material.depthWrite,vertexColors:material.vertexColors});
        fallback.set(material,replacement);
      }
      object.material=fallback.get(material);
    }
    await renderer.compileAsync(scene,camera).catch(()=>{});
  }
}
