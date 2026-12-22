import * as T from './vendor/three.module.js';

// A periodic noise atlas keeps the everyday sky inexpensive, including mirror views.
export function streamSky(scene,edition,options) {
  const size=128, pixels=new Uint8Array(size*size);
  let seed=17431;
  for(let i=0;i<pixels.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels[i]=seed>>>24;}
  const noise=new T.DataTexture(pixels,size,size,T.RedFormat);
  noise.wrapS=noise.wrapT=T.RepeatWrapping;noise.generateMipmaps=true;
  noise.minFilter=T.LinearMipmapLinearFilter;noise.magFilter=T.LinearFilter;noise.needsUpdate=true;
  const uniforms={noiseMap:{value:noise},clock:{value:0},night:{value:0},rain:{value:0},mist:{value:0},
    sunset:{value:0},skyBlue:{value:0},sunDir:{value:new T.Vector3()},cloudLayer:{value:1},wind:{value:new T.Vector2()}};
  let stars,released=false;
  if(edition){
    stars=new T.TextureLoader().load(new URL('./assets/gt-materials/stars.jpg',import.meta.url).href,()=>{
      void options.gtAsset?.('stars.jpg').then(async blob=>{
        if(!blob)return;
        const image=await createImageBitmap(blob,{imageOrientation:'flipY'});
        if(released){image.close();return;}
        stars.image=image;stars.flipY=false;stars.needsUpdate=true;
      }).catch(()=>{});
    });
    stars.colorSpace=T.SRGBColorSpace;stars.wrapS=T.RepeatWrapping;
    uniforms.starMap={value:stars};uniforms.skymotion={value:new T.Vector2()};
    uniforms.cameraAltitude={value:0};uniforms.premiumClouds={value:options.gtAsset?1:0};
  }
  const material=new T.ShaderMaterial({side:T.BackSide,depthTest:true,depthFunc:T.LessEqualDepth,depthWrite:false,uniforms,
    vertexShader:'varying vec3 direction;void main(){direction=position;vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=p.xyww;}',
    fragmentShader:`varying vec3 direction;uniform sampler2D noiseMap;uniform vec2 wind;
    uniform float clock,night,rain,mist,sunset,cloudLayer,skyBlue;uniform vec3 sunDir;
    ${edition?`uniform sampler2D starMap;uniform vec2 skymotion;uniform float cameraAltitude,premiumClouds;
    float cloudDensity(vec3 at){
      vec2 p=at.xz*.00052+wind+vec2(clock*.00035,clock*.00014);
      p+=vec2(texture2D(noiseMap,p*.42).r,texture2D(noiseMap,p*.51+.33).r)*.14;
      float y=at.y*.003;
      float detail=texture2D(noiseMap,p+vec2(y*.013,y*.023)).r*.75+
        texture2D(noiseMap,p*3.3-vec2(y*.017,y*.009)).r*.25;
      return smoothstep(.47-rain*.12,.71-rain*.08,detail)*
        smoothstep(1150.,1370.,at.y)*(1.-smoothstep(1700.,1850.,at.y));
    }
    float phase(float g,float mu){
      return (1.-g*g)/pow(max(.06,1.+g*g-2.*g*mu),1.5);
    }
    `:''}
    void main(){
      vec3 ray=normalize(direction);float h=max(0.,ray.y), facing=max(0.,dot(ray,sunDir));
      vec3 horizon=mix(mix(vec3(.52,.67,.78),vec3(.53,.78,.98),skyBlue),vec3(.82,.44,.26),sunset*(.3+.7*facing));
      vec3 zenith=mix(mix(vec3(.095,.29,.53),vec3(.067,.34,.80),skyBlue),vec3(.22,.21,.34),sunset);
      vec3 sky=mix(horizon,zenith,sqrt(h));sky=mix(sky,vec3(.012,.024,.052)+.024*(1.-h),night);
      sky+=vec3(1.,.74,.48)*(pow(facing,9000.)*3.+pow(facing,33.)*.16)*(1.-night)*(1.-rain);
      ${edition?`if(night>.01&&h>.01){
        float sl=sin(skymotion.x),cl=cos(skymotion.x);
        vec3 equatorial=vec3(ray.x,ray.y*sl-ray.z*cl,ray.y*cl+ray.z*sl);
        vec2 starUV=vec2(.5-(atan(equatorial.x,equatorial.z)+skymotion.y)/6.2831853,
          .5+asin(clamp(equatorial.y,-1.,1.))/3.1415927);
        vec3 star=texture2D(starMap,starUV).rgb;
        sky+=star*night*smoothstep(.015,.19,h)*(1.-mist)*(1.-rain*.74)*1.65;
      }`:''}
      ${edition?`if(cloudLayer>.5&&abs(ray.y)>.008){
        float a=(1150.-cameraAltitude)/ray.y,b=(1850.-cameraAltitude)/ray.y;
        float start=max(0.,min(a,b)),stop=min(12500.,max(a,b));
        float samples=mix(6.,11.,premiumClouds);
        if(stop>start){
          float stepSize=(stop-start)/samples;
          float trans=1.;vec3 light=vec3(0.);
          float scatter=.67*phase(.55,dot(ray,sunDir))+.33*phase(-.25,dot(ray,sunDir));
          for(int i=0;i<11;i++){
            if(float(i)>=samples||trans<.04)break;
            float wave=start+(float(i)+.5)*stepSize;
            vec3 p=vec3(0.,cameraAltitude,0.)+ray*wave;
            float density=cloudDensity(p)*smoothstep(0.,40.,wave);
            float extinction=exp(-density*stepSize*.0042);
            float shadow=exp(-cloudDensity(p+sunDir*155.)*.95-cloudDensity(p+sunDir*310.)*.55);
            vec3 daylight=mix(vec3(.55,.64,.75),vec3(.97,.94,.86),shadow);
            vec3 lit=mix(daylight*(.78+.085*scatter),vec3(.025,.039,.063),night);
            light+=trans*(1.-extinction)*lit;trans*=extinction;
          }
          sky=sky*trans+light;
        }
      }`:`if(h>.015&&cloudLayer>.5){
        vec2 p=ray.xz/(h+.16)*.019+wind+vec2(clock*.00013,clock*.000048);
        float shape=texture2D(noiseMap,p).r*.60+texture2D(noiseMap,p*2.13).r*.28+texture2D(noiseMap,p*5.03).r*.12;
        float shadow=smoothstep(.48,.82,shape);
        float cover=smoothstep(.50-.17*rain,.70-.12*rain,shape)*smoothstep(.015,.14,h);
        vec3 cloud=mix(vec3(.95,.93,.87),vec3(.45,.55,.64),shadow);
        cloud=mix(cloud,vec3(.40,.46,.52),rain*.74)*(1.-night*.93);
        sky=mix(sky,cloud,cover);
      }`}
      sky=mix(sky,mix(horizon,vec3(.052,.065,.084),night),mist*.72*(1.-h*.6));
      gl_FragColor=vec4(sky,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  const mesh=new T.Mesh(new T.SphereGeometry(900,24,12),material);
  // xyww puts the dome at far depth. Let opaque geometry reject hidden
  // cloud pixels before shading, then draw transparent glass and rain.
  mesh.frustumCulled=false;mesh.renderOrder=100;scene.add(mesh);
  return {update(camera,t,night,rain,fog,sunset,sun,cinematic,gps){
    mesh.position.copy(camera.position);uniforms.clock.value=t;uniforms.night.value=night;
    uniforms.rain.value=rain;uniforms.mist.value=fog;uniforms.sunset.value=sunset;
    uniforms.skyBlue.value=options.lightingStyle==='blue'?1:0;
    uniforms.sunDir.value.copy(sun);uniforms.cloudLayer.value=cinematic&&!edition?0:1;
    uniforms.wind.value.set(camera.position.x*.000002,camera.position.z*.000002);
    if(gps&&stars){
      uniforms.cameraAltitude.value=camera.position.y;
      const sinceJ2000=Date.now()/86400000-10957.5;
      const angle=((280.46061837+360.98564736629*sinceJ2000+gps.lon)%360)*Math.PI/180;
      uniforms.skymotion.value.set(gps.lat*Math.PI/180,angle);
    }
  },dispose(){released=true;mesh.removeFromParent();mesh.geometry.dispose();material.dispose();noise.dispose();stars?.image?.close?.();stars?.dispose();}};
}
