// GPU inverse FFT, following Tessendorf's Simulating Ocean Water.
// Periodic 128 m patch, two radix-2 transforms, updated at most 15 times/s.
import * as T from './vendor/three.module.js';
// Periodic normal atlas, two independent bands packed into RG and BA.
function rippleAtlas(){
 const n=128,bytes=new Uint8Array(n*n*4);
 for(let y=0,i=0;y<n;y++)for(let x=0;x<n;x++){
   for(let band=0;band<2;band++){
     let dx=0,dz=0;
     for(let k=1;k<=8;k++){
       const a=(k*13+band*9)%23-11,b=(k*7+band*3)%17-8;
       const s=Math.cos((a*x+b*y)*Math.PI*2/n+2.73*k)/Math.hypot(a,b);
       dx+=a*s;dz+=b*s;
     }
     bytes[i++]=128+Math.max(-126,Math.min(126,dx*27));
     bytes[i++]=128+Math.max(-126,Math.min(126,dz*27));
   }
 }
 const map=new T.DataTexture(bytes,n,n);
 map.wrapS=map.wrapT=T.RepeatWrapping;map.generateMipmaps=true;
 map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter;map.needsUpdate=true;
 return map;
}
export function captureSea(renderer){
 const target=renderer.getRenderTarget();
 if(target?.captureWater)target.captureWater();
 else ocean.seaScreen.value=0;
}
export const waveCode=`
uniform float freeze;
vec3 swell(vec2 p,vec2 d,float k,float amp,float t,inout vec3 J){
 float phase=dot(p,d)*k-sqrt(9.81*k)*t;
 float c=amp*.94*sin(phase)*k;
 J-=c*vec3(d.x*d.x,d.y*d.y,d.x*d.y);
 return vec3(d.x*.94*cos(phase),sin(phase),d.y*.94*cos(phase))*amp;
}
vec3 breakers(vec2 p,float t,out float compression){
 vec3 J=vec3(1.,1.,0.);
 vec3 m=swell(p,vec2(.91,.4146),.28,.205,t,J);
 m+=swell(p,vec2(-.38,.925),.49,.117,t,J);
 m+=swell(p,vec2(.74,-.673),.83,.072,t,J);
 m+=swell(p,vec2(.16,.987),1.29,.036,t,J);
 compression=1.-(J.x*J.y-J.z*J.z);
 return m;
}`;
export const ocean={freeze:{value:0},screenScene:{value:null},screenDepth:{value:null},seaScreen:{value:0},seaLens:{value:new T.Vector4()},rippleMap:{value:rippleAtlas()},coastalProbe:{value:null},swellField:{value:null},seaFx:{value:0}};
export const seaCode=`
uniform float freeze;
uniform sampler2D rippleMap;
vec3 sheetIce(vec2 p){
 vec2 a=p*.72+sin(p.yx*.21);
 float frost=texture2D(rippleMap,fract(a*.083)).r;
 float grain=texture2D(rippleMap,fract(a*.43)).b;
 float seam=pow(1.-abs(sin(a.x*.4+cos(a.y*.51)+frost*.09)),38.);
 return mix(vec3(.19,.33,.42),vec3(.69,.83,.88),clamp(frost*.46+grain*.18+seam*.26,0.,1.));
}

uniform sampler2D screenScene,screenDepth;
uniform float seaScreen;
uniform vec4 seaLens;
uniform mat4 projectionMatrix;
vec2 rippleSlope(vec2 p,float t){
 vec2 n=texture2D(rippleMap,p*.104+vec2(-.042,.025)*t).rg-.5;
 n+=.58*(texture2D(rippleMap,p.yx*.32-vec2(.082,.048)*t).ba-.5);
 return n*.135;
}
float capFoam(vec2 p,float t,float fold){
 vec4 a=texture2D(rippleMap,p*.073+vec2(-.052,.017)*t);
 vec4 b=texture2D(rippleMap,p.yx*.238-vec2(.049,.057)*t+a.rg*.025);
 float textureFoam=dot(a.rb,vec2(.34,.26))+.25*b.g+.15*b.a;
 float edge=smoothstep(.04,.138,fold);
 return edge*smoothstep(.64-.27*edge,.81-.24*edge,textureFoam);
}
float waterZ(vec2 uv){
 float z=texture2D(screenDepth,uv).x;
 return seaLens.z>0.?exp2(z*seaLens.z)-1.:seaLens.x*seaLens.y/max(.0001,seaLens.y-z*(seaLens.y-seaLens.x));
}
vec3 screenWater(vec3 wp,vec3 R,vec2 slope,vec3 fallback,inout vec3 body,vec3 trans,inout float foam){
 if(seaScreen<.5)return fallback;
 vec3 p=(viewMatrix*vec4(wp,1.)).xyz;
 if(p.z< -230.)return fallback;
 vec2 uv=gl_FragCoord.xy/vec2(textureSize(screenScene,0));
 float gap=max(0.,waterZ(uv)+p.z);
 float rim=(1.-smoothstep(.06,1.36,gap))*smoothstep(.001,.066,gap);
 foam+=rim*(.34+min(.62,length(slope)*3.));
 vec2 bend=clamp(uv+slope*min(.095,gap*.057),.002,.998);
 float back=waterZ(bend);
 if(back> -p.z+.04&&back< -p.z+18.){
   vec3 bottom=texture2D(screenScene,bend).rgb;
   vec3 light=max(trans,exp(-gap*vec3(.48,.23,.15)));
   body=mix(body,bottom*vec3(.86,.99,1.),.78*light);
 }
 vec3 dir=mat3(viewMatrix)*R;
 float len=.29;
 for(int i=0;i<9;i++){
   vec3 q=p+dir*len;
   if(q.z>-.1)break;
   vec4 clip=projectionMatrix*vec4(q,1.);
   vec2 at=clip.xy/clip.w*.5+.5;
   vec2 e=min(at,1.-at);
   if(min(e.x,e.y)<.002)break;
   float dz=-q.z-waterZ(at);
   if(dz>0.&&dz<.32+len*.23){
     vec3 hit=min(vec3(3.),texture2D(screenScene,at).rgb);
     return mix(fallback,hit,.72*smoothstep(0.,.13,min(e.x,e.y)));
   }
   len=len*1.76+.23;
 }
 return fallback;
}
uniform samplerCube coastalProbe;
uniform sampler2D swellField;
uniform float seaFx;
vec2 swellSlope(vec2 p){
 if(seaFx<.5)return vec2(0.);
 vec2 uv=p/128.,d=vec2(1./64.,0.);
 return vec2(texture2D(swellField,uv+d).r-texture2D(swellField,uv-d).r,
 texture2D(swellField,uv+d.yx).r-texture2D(swellField,uv-d.yx).r)*.25;
}
vec3 coastalSky(vec3 sky,vec3 ray,float distanceM){
 if(seaFx<1.5)return sky;
 vec3 local=textureCube(coastalProbe,ray).rgb;
 return mix(sky,local,.82*(1.-smoothstep(30.,150.,distanceM))*(1.-smoothstep(.35,.84,ray.y)));
}`;
export function spectrum(){
 const targets=[0,1].map(()=>new T.WebGLRenderTarget(64,64,{type:T.HalfFloatType,depthBuffer:false,wrapS:T.RepeatWrapping,wrapT:T.RepeatWrapping}));
 const u={src:{value:null},stage:{value:0},seconds:{value:0}};
 const mat=new T.ShaderMaterial({uniforms:u,depthTest:false,depthWrite:false,
 vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
 fragmentShader:`
 uniform sampler2D src;uniform int stage;uniform float seconds;
 const float tau=6.2831853;
 vec2 mul(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
 vec2 seed(vec2 k){
   vec2 h=fract(sin(vec2(dot(k,vec2(12.91,37.7)),dot(k,vec2(84.3,19.1))))*4123.7);
   return sqrt(-2.*log(max(.0001,h.x)))*vec2(cos(tau*h.y),sin(tau*h.y));
 }
 int rev(int i){int r=0;for(int j=0;j<6;j++){r=r*2+i%2;i/=2;}return r;}
 void main(){
   ivec2 p=ivec2(gl_FragCoord.xy);vec2 outH;
   if(stage==0){
     vec2 id=mod(vec2(rev(p.x),rev(p.y))+32.,64.)-32.;
     vec2 k=id*tau/128.;float m=length(k);
     if(m<.001||max(abs(id.x),abs(id.y))>=32.){gl_FragColor=vec4(0.);return;}
     float w=sqrt(9.81*m)*seconds;
     float amp=.00082*exp(-.006/(m*m)-.45*m*m)*abs(dot(k/m,vec2(.8,.6)))/(m*m);
     vec2 phase=vec2(cos(w),sin(w));
     outH=amp*(mul(seed(id),phase)+mul(seed(-id),phase)*vec2(1.,-1.));
   }else{
     int stride=1<<((stage-1)%6);
     ivec2 axis=stage<=6?ivec2(1,0):ivec2(0,1);
     int j=(stage<=6?p.x:p.y)%(stride*2);
     ivec2 a=p-axis*(j>=stride?stride:0);
     float w=tau*float(j)/float(stride*2);
     outH=texelFetch(src,a,0).rg+mul(texelFetch(src,a+axis*stride,0).rg,vec2(cos(w),sin(w)));
   }
   gl_FragColor=vec4(outH,0.,1.);
 }`});
 const mesh=new T.Mesh(new T.PlaneGeometry(2,2),mat);mesh.frustumCulled=false;
 const cam=new T.Camera();let last=-Infinity;
 return {update(renderer,t){
   if(t>=last&&t-last<1/15)return;
   const prior=renderer.getRenderTarget();
   try{
     u.seconds.value=t;
     for(let i=0;i<=12;i++){
       u.stage.value=i;u.src.value=targets[1-i%2].texture;
       renderer.setRenderTarget(targets[i%2]);renderer.render(mesh,cam);
     }
     ocean.swellField.value=targets[0].texture;last=t;
   }finally{renderer.setRenderTarget(prior);}
 },dispose(){for(const target of targets)target.dispose();mesh.geometry.dispose();mat.dispose();
 ocean.seaFx.value=0;ocean.swellField.value=null;ocean.coastalProbe.value=null;}};
}
