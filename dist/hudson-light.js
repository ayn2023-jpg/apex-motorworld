import * as T from './vendor/three.module.js';
import {DeferredLighting,GTAO,SSGI,VolumetricClouds,VolumetricFog,Bloom,ToneMapping} from './shader-chunks.js';
import {flightClouds} from './flight-clouds.js';
import {cloudVolume} from './atmosphere.js?v=27';
import {ocean} from './ocean.js';

// All intermediate targets are linear. Colour textures use the loader's sRGB
// metadata. Normals, depth, weather fields and material masks are data.
const vertexShader=`
varying vec2 st;
void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const common=`
varying vec2 st;
uniform sampler2D src,smallTex,depthMap;
uniform vec2 delta;
uniform vec4 lens;
const vec3 Y=vec3(.2126,.7152,.0722);
vec3 finiteRGB(vec3 c){
  // A single invalid channel can tint a whole bloom level.
  if(!all(lessThanEqual(abs(c),vec3(65504.))))return vec3(0.);
  c=max(c,vec3(0.));
  return c*min(1.,12./max(max(c.r,c.g),max(c.b,.001)));
}
float linearZ(vec2 uv){
  float z=textureLod(depthMap,uv,0.).x;
  return lens.z>0.?exp2(z*lens.z)-1.:lens.x*lens.y/max(.00001,lens.y-z*(lens.y-lens.x));
}
vec4 tap(sampler2D tex,vec2 h){
  vec2 k=vec2(h.x,-h.y);
  return (texture2D(tex,st+h)+texture2D(tex,st-h)+texture2D(tex,st+k)+texture2D(tex,st-k))*.25;
}`;
const reduce=Bloom+`
uniform bool first;
void main(){
  vec4 sample4=tap(src,delta*.5);
  vec3 c=finiteRGB(sample4.rgb);
  float l=dot(c,Y);
  if(first){
    vec2 a=delta*.5,b=vec2(a.x,-a.y);
    vec4 sums=karisTap(finiteRGB(texture2D(src,st+a).rgb))+karisTap(finiteRGB(texture2D(src,st-a).rgb))
      +karisTap(finiteRGB(texture2D(src,st+b).rgb))+karisTap(finiteRGB(texture2D(src,st-b).rgb));
    c=sums.rgb/max(.001,sums.a);
    c=bloomKnee(c,dot(c,Y));
  }
  gl_FragColor=vec4(c,first?min(l,2.):sample4.a);
}`;
const expand=`
void main(){
  gl_FragColor=mix(texture2D(src,st),tap(smallTex,delta*.72),.56);
}`;
// Screen-space horizon angles with a short diffuse colour gather. Work at
// half resolution and reject samples across large depth discontinuities.
const indirect=DeferredLighting+GTAO+SSGI+`
uniform vec2 invFocal;
uniform float radius;
vec3 viewPos(vec2 uv){return vec3((uv*2.-1.)*invFocal,-1.)*linearZ(uv);}
void main(){
  vec3 p=viewPos(st);
  vec3 norm=cross(dFdx(p),dFdy(p));
  if(p.z< -95.||dot(norm,norm)<1.e-15){gl_FragColor=vec4(0.,0.,0.,1.);return;}
  vec3 N=normalize(norm);
  float ao=0.;vec3 bounce=vec3(0.);
  vec3 view=normalize(-p),base=clamp(finiteRGB(texture2D(src,st).rgb),.06,1.);
  vec2 stepUV=min(vec2(.06),vec2(radius)/(-p.z*invFocal));
  vec2 dir=vec2(.924,.383);
  for(int i=0;i<6;i++){
    float horizon=0.;
    for(int j=0;j<2;j++){
      vec2 uv=st+dir*(delta+stepUV*(j==0?.14:.52));
      vec3 v=viewPos(uv)-p;
      float r2=dot(v,v);
      float w=horizonWeight(N,v);
      horizon=max(horizon,w);
      bounce+=gatherBounce(finiteRGB(textureLod(src,uv,0.).rgb),w,N,view,v*inversesqrt(.00001+r2),base);
    }
    ao+=horizon;
    dir=mat2(.5,.866,-.866,.5)*dir;
  }
  gl_FragColor=vec4(bounce*.092,horizonVisibility(ao,-p.z));
}`;
const froxelPass=VolumetricFog+`
uniform mat4 eyeToWorld;
uniform vec2 invFocal,mistTime;
uniform vec3 hazeColor;
void main(){
  vec2 tile=floor(st*4.);
  float layer=(tile.x+tile.y*4.)/15.;
  vec3 ray=mat3(eyeToWorld)*vec3((fract(st*4.)*2.-1.)*invFocal,-1.);
  gl_FragColor=fogSlice(eyeToWorld[3].xyz,ray,185.*layer*layer,mistTime.x,mistTime.y,hazeColor);
}`;
const finish=ToneMapping+VolumetricClouds+`
uniform sampler2D indirectMap,airMap;
uniform bool flightVolume,groundClouds;
uniform bool gather;
uniform vec2 invFocal;
uniform mat4 eyeToWorld;
uniform vec3 hazeColor;
uniform vec2 mistTime;
uniform sampler2D froxels;
vec4 sliceAt(float layer){
  vec2 tile=vec2(mod(layer,4.),floor(layer/4.));
  vec2 edge=vec2(2.)/vec2(textureSize(froxels,0));
  return texture2D(froxels,(tile+clamp(st,edge,1.-edge))*.25);
}
vec3 groundMist(vec3 c){
  if(mistTime.x<.04)return c;
  float slice=15.*sqrt(clamp(linearZ(st)/185.,0.,1.));
  vec4 fog=mix(sliceAt(floor(slice)),sliceAt(min(15.,floor(slice)+1.)),fract(slice));
  return c*fog.a+fog.rgb;
}
void main(){
  vec3 c=finiteRGB(texture2D(src,st).rgb);
  vec4 blur=texture2D(smallTex,st);
  vec4 indirectLight=gather?texture2D(indirectMap,st):vec4(0.,0.,0.,1.);
  float l=dot(c,Y);
  float dark=(1.-smoothstep(.02,.38,blur.a))*(1.-smoothstep(.08,.5,l));
  c=(c*indirectLight.a+indirectLight.rgb)*(1.+.28*dark)+.079*min(finiteRGB(blur.rgb),vec3(6.));
  if(flightVolume&&(groundClouds?texture2D(depthMap,st).r>=.999999:linearZ(st)>48.)){
    // Resolve stratified cloud samples before the tone curve.
    vec2 px=1./vec2(textureSize(airMap,0));
    vec4 centre=texture2D(airMap,st);
    vec4 air=centre*2.8;
    float total=2.8,centerZ=linearZ(st);
    for(int i=0;i<4;i++){
      vec2 axis=i==0?vec2(1.,0.):i==1?vec2(-1.,0.):i==2?vec2(0.,1.):vec2(0.,-1.);
      vec4 neighbor=texture2D(airMap,st+axis*px*.91);
      float weight=cloudBilateral(centre,neighbor,linearZ(st+axis*px*.91),centerZ);
      air+=neighbor*weight;total+=weight;
      vec4 diagonal=texture2D(airMap,st+vec2(axis.x-axis.y,axis.x+axis.y)*px*.96);
      float corner=.58*cloudBilateral(centre,diagonal,linearZ(st+vec2(axis.x-axis.y,axis.x+axis.y)*px*.96),centerZ);
      air+=diagonal*corner;total+=corner;
    }
    air/=total;
    c=c*(1.-air.a)+air.rgb;
  }
  c=filmicACES(finiteRGB(groundMist(c))*1.18);
  l=clamp(dot(c,Y),0.,1.);
  vec3 tone=mix(vec3(.946,1.006,1.08),vec3(1.055,1.005,.938),smoothstep(.12,.73,l));
  c*=mix(tone,vec3(1.),smoothstep(.72,.98,l));
  float chroma=max(max(c.r,c.g),c.b)-min(min(c.r,c.g),c.b);
  c=mix(vec3(l),c,1.055-.15*smoothstep(.35,.93,chroma));
  // Compress towards grey when any channel would leave the display gamut.
  vec3 v=c-l;
  float s=min(1.,min((1.-l)/max(.0001,max(v.r,max(v.g,v.b))),l/max(.0001,-min(v.r,min(v.g,v.b)))));
  c=vec3(l)+v*s;
  // This is the sole display transfer, all earlier passes stay linear.
  gl_FragColor=vec4(displaySRGB(c),1.);
}`;

// Use neutral texels until the flight-only data arrives.
function flightNoise(){
  const billows=new T.Data3DTexture(new Uint8Array([128,128]),1,1,1);
  const ranks=new T.DataTexture(new Uint8Array([128]),1,1,T.RedFormat);
  billows.format=T.RGFormat;billows.minFilter=billows.magFilter=T.LinearFilter;
  billows.wrapS=billows.wrapT=billows.wrapR=T.RepeatWrapping;
  billows.needsUpdate=ranks.needsUpdate=true;
  let started=false;
  const controller=new AbortController();
  async function load(texture,name,image,count){
    try{
      const res=await fetch(new URL('./assets/gt-materials/'+name+'.bin',import.meta.url),{signal:controller.signal});
      const data=new Uint8Array(await res.arrayBuffer());
      if(!res.ok||data.length!==count)throw Error(name+' density data');
      if(controller.signal.aborted)return;
      texture.dispose();texture.image={...image,data};texture.needsUpdate=true;
    }catch(error){if(!controller.signal.aborted)console.warn(error);}
  }
  return {billows,ranks,start(){
    if(started)return;
    started=true;
    load(billows,'billows',{width:96,height:96,depth:96},96**3*2);
    load(ranks,'flight-blue',{width:64,height:64},4096);
  },dispose(){controller.abort();billows.dispose();ranks.dispose();}};
}
export function hudsonLight(renderer,quality={}){
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.02;
  if(!renderer.extensions.has('EXT_color_buffer_float'))return {
    draw:(scene,camera)=>renderer.render(scene,camera),dispose(){}
  };
  const target=(depth=false)=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,format:T.RGBAFormat,internalFormat:'RGBA16F',depthBuffer:depth,
    ...(depth?{depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType)}:{})});
  const basePerformance=quality.performance;
  const hdr=target(true),snapshot=target(true),gi=target(),fogGrid=target();
  fogGrid.setSize(basePerformance?192:320,basePerformance?112:180);
  let clouds=target(),history=target(),lastCloud=-Infinity,phase=0;
  const lastEye=new T.Vector3(),lastView=new T.Matrix4();
  const down=Array.from({length:quality.performance?3:4},()=>target()),up=down.slice(1).map(()=>target());
  const noise=flightNoise();
  const size=new T.Vector2(),lens=new T.Vector4(),invFocal=new T.Vector2();
  const u={froxels:{value:fogGrid.texture},src:{value:null},smallTex:{value:null},depthMap:{value:hdr.depthTexture},indirectMap:{value:null},
    lastCloudMap:{value:null},lastView:{value:lastView},historyWeight:{value:0},phaseOffset:{value:0},
    billows:{value:noise.billows},ranks:{value:noise.ranks},volume:{value:cloudVolume()},airSun:{value:new T.Vector3()},airOrigin:{value:new T.Vector3()},
    groundClouds:{value:false},flightVolume:{value:false},airMap:{value:clouds.texture},airWeather:{value:new T.Vector4()},
    gather:{value:!quality.performance},radius:{value:.78},delta:{value:new T.Vector2()},
    mistTime:{value:new T.Vector2()},eyeToWorld:{value:new T.Matrix4()},hazeColor:{value:new T.Color()},
    lens:{value:lens},invFocal:{value:invFocal},first:{value:false}};
  const materials=[reduce,expand,indirect,finish,VolumetricClouds+flightClouds,froxelPass].map(code=>new T.ShaderMaterial({
    uniforms:u,defines:{AIR_STEPS:basePerformance?30:44},vertexShader,fragmentShader:common+code,depthTest:false,depthWrite:false,toneMapped:false
  }));
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),materials[0]),screen=new T.OrthographicCamera(-1,1,1,-1,0,1);
  quad.frustumCulled=false;
  const pass=(i,input,out,smaller=input)=>{
    u.src.value=input.texture;u.smallTex.value=smaller.texture;
    u.delta.value.set(1/smaller.width,1/smaller.height);
    quad.material=materials[i];renderer.setRenderTarget(out);renderer.render(quad,screen);
  };
  let copied=false;
  hdr.captureWater=()=>{
    if(copied)return;
    copied=true;
    snapshot.setSize(hdr.width,hdr.height);
    renderer.initRenderTarget(snapshot);
    renderer.setRenderTarget(hdr);
    renderer.copyFramebufferToTexture(snapshot.texture);
    renderer.copyTextureToTexture(hdr.depthTexture,snapshot.depthTexture);
    renderer.setRenderTarget(hdr);
    ocean.screenScene.value=snapshot.texture;ocean.screenDepth.value=snapshot.depthTexture;
    ocean.seaLens.value.copy(lens);ocean.seaScreen.value=1;
  };
  let previous=0,slow=0;
  function draw(scene,camera,fog=0,time=0){
    renderer.getDrawingBufferSize(size);
    const w=size.x,h=size.y;if(!w||!h)return;
    const now=performance.now(),elapsed=previous?now-previous:0;
    previous=now;
    if(previous&&elapsed<1600)slow=T.MathUtils.clamp(slow+(elapsed>80?4:elapsed>44?1:-1),0,35);
    if(slow>=18)u.gather.value=false;
    if(slow<=4&&!quality.performance)u.gather.value=true;
    hdr.setSize(w,h);
    lens.set(camera.near,camera.far,renderer.capabilities.logarithmicDepthBuffer?Math.log2(camera.far+1):0,0);
    invFocal.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5]);
    copied=false;ocean.seaScreen.value=0;
    renderer.setRenderTarget(hdr);
    try{
      renderer.render(scene,camera);
      ocean.seaScreen.value=0;
      for(let i=0;i<down.length;i++){
        down[i].setSize(Math.max(1,w>>(i+1)),Math.max(1,h>>(i+1)));
        u.first.value=i===0;pass(0,i?down[i-1]:hdr,down[i]);
      }
      for(let i=up.length-1;i>=0;i--){
        up[i].setSize(down[i].width,down[i].height);
        pass(1,down[i],up[i],up[i+1]||down[i+1]);
      }
      if(u.gather.value){
        gi.setSize(down[0].width,down[0].height);
        pass(2,hdr,gi);u.indirectMap.value=gi.texture;
      }
      u.eyeToWorld.value.copy(camera.matrixWorld);
      u.flightVolume.value=!!(camera.userData.cloudFlight&&camera.userData.airWeather);
      if(u.flightVolume.value){
        noise.start();
        u.groundClouds.value=!!camera.userData.groundClouds;
        const ground=u.groundClouds.value;
        const reduced=quality.performance||slow>=18;
        const div=ground?(reduced?2.85:2.15):(reduced?1.92:1.58);
        const height=Math.min(h,Math.max(ground?244:reduced?360:512,Math.round(h/div)));
        clouds.setSize(Math.max(1,Math.round(w*height/h)),height);
        const elapsed=time-lastCloud;
        const valid=history.width===clouds.width&&history.height===height&&elapsed>=0&&elapsed<.22
          &&lastEye.distanceToSquared(camera.position)<120*120;
        u.lastCloudMap.value=valid?history.texture:null;
        u.historyWeight.value=valid?Math.min(.87,Math.exp(-elapsed*5)):0;
        u.phaseOffset.value=valid?((phase++*7)%16)/16:0;
        u.airOrigin.value.copy(camera.userData.airOrigin);
        u.airSun.value.copy(camera.userData.airSun).normalize();
        u.airWeather.value.copy(camera.userData.airWeather);
        pass(4,hdr,clouds);
        u.airMap.value=clouds.texture;
        lastEye.copy(camera.position);
        lastView.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        lastCloud=time;
        [clouds,history]=[history,clouds];
      }else lastCloud=-Infinity;
      u.mistTime.value.set(scene.fog?fog:0,time);
      if(scene.fog)u.hazeColor.value.copy(scene.fog.color);
      if(u.mistTime.value.x>=.04)pass(5,hdr,fogGrid);
      pass(3,hdr,null,up[0]);
    }finally{renderer.setRenderTarget(null);ocean.seaScreen.value=0;}
  }
  async function warm(scene,camera,roots=[],budgetMB=32){
    const before=renderer.getRenderTarget();
    // Compile against the actual linear HDR target, including hidden lobbies.
    try{
      renderer.setRenderTarget(hdr);
      await renderer.compileAsync(scene,camera);
      for(const root of roots)await renderer.compileAsync(root,camera,scene);
      // Upload nearby wall and floor maps now instead of stalling when a
      // doorway first enters view. Bound extra GPU residency on small cards.
      const textures=new Set();
      for(const root of roots)root.traverse(o=>{
        if(!o.isMesh||o.isSkinnedMesh)return;
        for(const m of [].concat(o.material)){
          for(const t of [m.map,m.normalMap,m.roughnessMap]){
            if(t?.image?.width>1&&!t.isRenderTargetTexture)textures.add(t);
          }
        }
      });
      // Include actual storefront, traffic and street textures in the
      // upload pass, even if their meshes face away from the spawn camera.
      scene.traverseVisible(o=>{
        if(!o.isMesh)return;
        for(const m of [].concat(o.material)){
          for(const t of [m.map,m.normalMap,m.roughnessMap,m.emissiveMap]){
            if(t?.image?.width>1&&!t.isRenderTargetTexture&&!t.isVideoTexture&&!t.isCanvasTexture&&
               !t.isDataTexture&&t.image.complete!==false)textures.add(t);
          }
        }
      });
      let remaining=budgetMB*1024*1024,count=0;
      for(const texture of textures){
        if(renderer.properties.get(texture).__version===texture.version)continue;
        const bytes=texture.image.width*texture.image.height*16/3;
        if(!Number.isFinite(bytes)||bytes>remaining)continue;
        remaining-=bytes;renderer.initTexture(texture);
        if(++count%4===0)await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      // Resolve lazy driver reflection before the first interactive frame.
      for(const program of renderer.info.programs??[])program.getUniforms();
    }finally{renderer.setRenderTarget(before);}
  }
  return {draw,warm,volumes:true,setBudget(scale){quality={...quality,performance:basePerformance||scale<.86};if(quality.performance)u.gather.value=false;},dispose(){
    noise.dispose();
    for(const obj of [hdr,snapshot,gi,fogGrid,clouds,history,...down,...up,...materials,quad.geometry])obj.dispose();
    ocean.screenScene.value=ocean.screenDepth.value=null;
  }};
}
