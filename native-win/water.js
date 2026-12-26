// Babylon Native cross-compiles these shader definitions for the selected D3D device.
export function sea(B,scene){
 const level=-.8;
 const plane=B.MeshBuilder.CreateGround('Coast',{width:1900,height:1900,subdivisions:200},scene);
 plane.position.y=level;
 const mirror=new B.MirrorTexture('reflected coast',512,scene,false);
 mirror.mirrorPlane=new B.Plane(0,-1,0,level);
 const below=new B.RenderTargetTexture('submerged coast',512,scene,false);
 for(const target of [mirror,below]){
   target.renderList=scene.meshes.filter(m=>m!==plane);
   target.refreshRate=2;
   scene.customRenderTargets.push(target);
 }
 below.onBeforeRenderObservable.add(()=>{scene.clipPlane=new B.Plane(0,1,0,-level)});
 below.onAfterRenderObservable.add(()=>{scene.clipPlane=null});
 const mat=new B.ShaderMaterial('Sea',scene,{
 vertexSource:`precision highp float;
 attribute vec3 position;
 uniform mat4 world,viewProjection;
 uniform float clock;
 varying vec4 clipPos;
 varying vec3 pos;
 void main(){
   pos=(world*vec4(position,1.)).xyz;
   pos.y+=.13*sin(dot(pos.xz,vec2(.12,.08))+clock)+.09*sin(pos.z*.21-clock*1.28);
   clipPos=viewProjection*vec4(pos,1.);
   gl_Position=clipPos;
 }`,
 fragmentSource:`precision highp float;
 varying vec3 pos;
 varying vec4 clipPos;
 uniform sampler2D reflectionMap,refractionMap;
 uniform vec3 eye;
 uniform float clock;
 void main(){
   vec2 slope=vec2(cos(pos.x*.87+pos.z*.31+clock*1.9),sin(pos.z*.42-clock*1.35+sin(pos.x*.22)));
   vec3 n=normalize(vec3(.075*slope.x,1.,.065*slope.y));
   vec3 viewDir=normalize(eye-pos);
   float fres=.018+.22*pow(1.-clamp(dot(viewDir,n),0.,1.),5.);
   vec2 uv=clamp(clipPos.xy/clipPos.w*.5+.5+slope*.009,.003,.997);
   vec3 reflected=texture2D(reflectionMap,uv).rgb;
   vec3 refracted=mix(vec3(.025,.24,.3),texture2D(refractionMap,uv-slope*.007).rgb,.78);
   float sun=pow(max(0.,dot(reflect(-viewDir,n),normalize(vec3(-.55,.85,.35)))),95.);
   gl_FragColor=vec4(mix(refracted,reflected,fres)+sun*vec3(.085,.075,.06),1.);
 }`},{attributes:['position'],uniforms:['world','viewProjection','clock','eye'],samplers:['reflectionMap','refractionMap']});
 mat.setTexture('reflectionMap',mirror);mat.setTexture('refractionMap',below);
 mat.setVector3('eye',scene.activeCamera.position);
 mat.backFaceCulling=false;plane.material=mat;
 return mat;
}
