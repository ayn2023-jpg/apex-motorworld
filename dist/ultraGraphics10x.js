import {ocean,spectrum} from './ocean.js';
import * as T from './vendor/three.module.js';

const vertexShader='varying vec2 uv0;void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}';
const effects=`
varying vec2 uv0;uniform sampler2D colorBuffer,depthBuffer;uniform mat4 invProj,proj;uniform mat3 cameraBasis;
uniform vec2 size;uniform float clock,wet,dark,snow,speed,steps;
float hash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
vec3 viewPos(vec2 uv,float d){vec4 p=invProj*vec4(uv*2.-1.,d*2.-1.,1.);return p.xyz/p.w;}
void main(){
 vec2 uv=uv0;float depth=texture2D(depthBuffer,uv).r;vec3 base=texture2D(colorBuffer,uv).rgb;
 vec3 v=viewPos(uv,depth),dir=normalize(cameraBasis*normalize(v));
 vec3 fx=vec3(0.);float alpha=0.;
 if(depth>.9999998&&dir.y>.02){
   float T0=1.;vec3 col=vec3(0.);float altitude=2.1;
   for(int i=0;i<18;i++){if(float(i)>=steps)break;float t=(altitude+float(i)*.065)/max(.08,dir.y);
     vec3 p=dir*t+vec3(clock*.013,0.,clock*.004);
     float density=smoothstep(.48-wet*.09,.79,noise3(p)*.62+noise3(p*2.71)*.27+noise3(p*6.8)*.11);
     float a=density*.21;vec3 light=mix(vec3(.34,.39,.45),vec3(1.07,.99,.85),1.-density*.9)*(1.-dark*.87);
     col+=T0*a*light;T0*=1.-a;
   }
   fx=col;alpha=1.-T0;
   fx+=vec3(.86,.69,.44)*pow(max(0.,dot(dir,normalize(vec3(-.5,.47,.71)))),13.)*T0*.19*(1.-dark);
 }else if(depth<.9999998){
   vec3 N=normalize(cross(dFdx(v),dFdy(v)));if(dot(N,-v)<0.)N=-N;
   float occlusion=0.;for(int k=0;k<6;k++){float a=float(k)*1.047;
     vec2 u=clamp(uv+vec2(cos(a),sin(a))*clamp(180./max(1.,-v.z),2.,9.)/size,.001,.999);
     vec3 delta=viewPos(u,texture2D(depthBuffer,u).r)-v;float dist=length(delta);
     occlusion+=max(0.,dot(delta,N)/max(.01,dist)-.08)*(1.-smoothstep(.18,2.4,dist));}
   alpha=clamp(occlusion*.075,0.,.34);
   if(wet>.12 && (cameraBasis*N).y>.55 && -v.z<100.){
     vec3 ray=reflect(normalize(v),N);for(int k=1;k<18;k++){
       vec3 sampleP=v+N*.15+ray*(.21*float(k*k));vec4 q=proj*vec4(sampleP,1.);
       if(q.w<=0.)break;vec2 u=q.xy/q.w*.5+.5;if(any(lessThan(u,vec2(.01)))||any(greaterThan(u,vec2(.99))))break;
       float d=texture2D(depthBuffer,u).r;float gap=viewPos(u,d).z-sampleP.z;
       if(d<.9999998&&gap>0.&&gap<1.+float(k)*.08){float a=wet*.26;fx+=texture2D(colorBuffer,u).rgb*a;alpha+=a;break;}
     }
   }
 }
 vec3 sun=normalize(vec3(-.5,.47,.71));vec3 sv=transpose(cameraBasis)*sun;
 if(sv.z<-.05 && dark<.95){vec4 sp=proj*vec4(sv,1.);vec2 target=sp.xy/sp.w*.5+.5;
   float light=0.;for(int i=1;i<=7;i++){vec2 rayUV=mix(uv,target,float(i)*.068);
     if(all(greaterThan(rayUV,vec2(0.)))&&all(lessThan(rayUV,vec2(1.))))light+=smoothstep(.999997,1.,texture2D(depthBuffer,rayUV).r);}
   fx+=vec3(.92,.73,.46)*(light/7.)*pow(max(0.,dot(dir,sun)),6.)*.085*(1.-dark);
 }
 gl_FragColor=vec4(fx,clamp(alpha,0.,1.));}`;
const composite=`
varying vec2 uv0;uniform sampler2D colorBuffer,effectBuffer;uniform vec2 size;uniform float speed;uniform sampler2D adapted;
void main(){vec2 p=uv0;vec3 col=texture2D(colorBuffer,p).rgb;
 vec2 blur=(p-.5)*min(speed*.000013,.0024);col=col*.65+texture2D(colorBuffer,p-blur).rgb*.35;
 vec4 fx=texture2D(effectBuffer,p);col=col*(1.-fx.a)+fx.rgb;
 // Luminance-only edge enhancement and a soft highlight halo.
 vec3 weights=vec3(.2126,.7152,.0722);
 vec3 avg=vec3(0.),halo=vec3(0.);
 for(int i=0;i<8;i++){
   float angle=float(i)*2.399963;
   vec2 stepUV=vec2(cos(angle),sin(angle))/size;
   vec3 sampleCol=texture2D(colorBuffer,p+stepUV*(2.+float(i)*1.65)).rgb;
   float lum=dot(sampleCol,weights);
   halo+=min(sampleCol,vec3(6.))*smoothstep(.86,2.6,lum);
   if(i<4)avg+=texture2D(colorBuffer,p+stepUV*1.35).rgb*.25;
 }
 float luma=dot(col,weights);
 float edge=dot(texture2D(colorBuffer,p).rgb-avg,weights);
 col*=1.+clamp(.30*edge/(luma+.08),-.09,.09);
 col*=mix(.96,1.09,smoothstep(.04,.86,luma));
 col+=halo*.014;
 gl_FragColor=vec4(col*texture2D(adapted,vec2(.5)).r,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;
export function cinema(renderer,scene,car){
  let config,frame=0;
  const size=new T.Vector2(),quadCamera=new T.Camera(),quadScene=new T.Scene();
  function create(){
    const buffer=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType});
    buffer.depthTexture=new T.DepthTexture(1,1,T.UnsignedIntType);
    const half=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
    const cube=new T.WebGLCubeRenderTarget(128,{generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter});
    const capture=new T.CubeCamera(.5,320,cube);
    const adapt=Array.from({length:2},()=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false}));
    const gl=renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info'),adapter=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'';
    const economical=/P1000|Iris|Intel|SwiftShader/i.test(adapter)||navigator.hardwareConcurrency<=8;
    const u={adapted:{value:adapt[0].texture},fresh:{value:1},colorBuffer:{value:buffer.texture},depthBuffer:{value:buffer.depthTexture},effectBuffer:{value:half.texture},
      invProj:{value:new T.Matrix4()},proj:{value:new T.Matrix4()},cameraBasis:{value:new T.Matrix3()},size:{value:size},clock:{value:0},
      wet:{value:0},dark:{value:0},snow:{value:0},speed:{value:0},steps:{value:economical?9:16},exposure:{value:1}};
    const material=fragmentShader=>new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:u,depthTest:false,depthWrite:false,transparent:false});
    const effect=material(effects),finish=material(composite),quad=new T.Mesh(new T.PlaneGeometry(2,2),effect);quad.frustumCulled=false;quadScene.add(quad);
    const paints=new Map();car.traverse(o=>{for(const m of [].concat(o.material??[]))if(m.isMeshStandardMaterial&&(m.metalness>.2||m.userData.vehicleGlazing))paints.set(m,m.envMap);});
    const meter=material(`uniform sampler2D colorBuffer,adapted;uniform float fresh;void main(){
      float sum=0.;for(int y=0;y<4;y++)for(int x=0;x<4;x++){vec3 c=texture2D(colorBuffer,(vec2(x,y)+.5)/4.).rgb;sum+=log(.015+dot(c,vec3(.2126,.7152,.0722)));}
      float target=clamp(.28/exp(sum/16.),.7,1.7);
      gl_FragColor=vec4(mix(texture2D(adapted,vec2(.5)).r,target,fresh>.5?1.:.10),0.,0.,1.);
    }`);
    return {fft:spectrum(),buffer,half,cube,capture,u,effect,finish,quad,paints,adapt,meter,meterIndex:0,lastProbe:-Infinity,probePosition:new T.Vector3(),economical};
  }
  function clear(){if(!config)return;const c=config;
    for(const [m,original] of c.paints){m.envMap=original;m.needsUpdate=true;}
    c.fft.dispose();c.quad.removeFromParent();c.quad.geometry.dispose();c.meter.dispose();for(const rt of c.adapt)rt.dispose();c.effect.dispose();c.finish.dispose();c.buffer.dispose();c.half.dispose();c.cube.dispose();config=null;
  }
  return {render(camera,enabled,t,weather,dark,speed){
    if(!enabled){clear();renderer.render(scene,camera);return;}
    const c=config??=create(),u=c.u;renderer.getDrawingBufferSize(size);
    if(c.buffer.width!==size.x||c.buffer.height!==size.y){c.buffer.setSize(size.x,size.y);c.half.setSize(Math.max(1,size.x>>1),Math.max(1,size.y>>1));}
    camera.updateMatrixWorld();u.invProj.value.copy(camera.projectionMatrixInverse);u.proj.value.copy(camera.projectionMatrix);u.cameraBasis.value.setFromMatrix4(camera.matrixWorld);
    u.clock.value=t;u.wet.value=weather.rain;u.dark.value=Number(dark);u.speed.value=Math.abs(speed);
    frame++;
    c.fft.update(renderer,t);
    ocean.seaFx.value=1;ocean.coastalProbe.value=null;
    const elapsed=t-c.lastProbe;
    if(car.visible && frame%3===1 && camera.position.distanceTo(car.getWorldPosition(c.capture.position))<60 &&
       (elapsed<0 || elapsed>(c.economical?.55:.20) && (elapsed>2.5 || c.probePosition.distanceToSquared(c.capture.position)>16))){
      c.lastProbe=t;c.probePosition.copy(c.capture.position);
      const visible=car.visible;car.visible=false;
      try{c.capture.update(renderer,scene);}finally{car.visible=visible;}
      for(const [m] of c.paints)if(m.envMap!==c.cube.texture){m.envMap=c.cube.texture;m.needsUpdate=true;}
    }
    if(Number.isFinite(c.lastProbe)){ocean.coastalProbe.value=c.cube.texture;ocean.seaFx.value=2;}
    const original=renderer.toneMapping;
    try{renderer.toneMapping=T.NoToneMapping;renderer.setRenderTarget(c.buffer);renderer.render(scene,camera);
      if(frame%4===1||u.fresh.value){c.meterIndex=1-c.meterIndex;const dst=c.adapt[c.meterIndex];
        renderer.setRenderTarget(dst);c.quad.material=c.meter;renderer.render(quadScene,quadCamera);u.adapted.value=dst.texture;u.fresh.value=0;}
      renderer.setRenderTarget(c.half);c.quad.material=c.effect;renderer.render(quadScene,quadCamera);
      renderer.setRenderTarget(null);renderer.toneMapping=T.ACESFilmicToneMapping;c.quad.material=c.finish;renderer.render(quadScene,quadCamera);
    }finally{renderer.setRenderTarget(null);renderer.toneMapping=original;}
  },dispose:clear};
}
