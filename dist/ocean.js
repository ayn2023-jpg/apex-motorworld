// GPU inverse FFT, following Tessendorf's Simulating Ocean Water.
// Periodic 128 m patch, two radix-2 transforms, updated at most 15 times/s.
import * as T from './vendor/three.module.js';
export const ocean={coastalProbe:{value:null},swellField:{value:null},seaFx:{value:0}};
export const seaCode=`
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
