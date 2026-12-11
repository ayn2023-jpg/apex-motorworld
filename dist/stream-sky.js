import * as T from './vendor/three.module.js';

// A periodic noise atlas keeps the everyday sky inexpensive, including mirror views.
export function streamSky(scene) {
  const size=128, pixels=new Uint8Array(size*size);
  let seed=17431;
  for(let i=0;i<pixels.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels[i]=seed>>>24;}
  const noise=new T.DataTexture(pixels,size,size,T.RedFormat);
  noise.wrapS=noise.wrapT=T.RepeatWrapping;noise.generateMipmaps=true;
  noise.minFilter=T.LinearMipmapLinearFilter;noise.magFilter=T.LinearFilter;noise.needsUpdate=true;
  const uniforms={noiseMap:{value:noise},clock:{value:0},night:{value:0},rain:{value:0},mist:{value:0},
    sunset:{value:0},sunDir:{value:new T.Vector3()},cloudLayer:{value:1},wind:{value:new T.Vector2()}};
  const material=new T.ShaderMaterial({side:T.BackSide,depthWrite:false,uniforms,
    vertexShader:'varying vec3 direction;void main(){direction=position;vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=p.xyww;}',
    fragmentShader:`varying vec3 direction;uniform sampler2D noiseMap;uniform vec2 wind;
    uniform float clock,night,rain,mist,sunset,cloudLayer;uniform vec3 sunDir;
    void main(){
      vec3 ray=normalize(direction);float h=max(0.,ray.y), facing=max(0.,dot(ray,sunDir));
      vec3 horizon=mix(vec3(.52,.67,.78),vec3(.82,.44,.26),sunset*(.3+.7*facing));
      vec3 zenith=mix(vec3(.095,.29,.53),vec3(.22,.21,.34),sunset);
      vec3 sky=mix(horizon,zenith,sqrt(h));sky=mix(sky,vec3(.012,.024,.052)+.024*(1.-h),night);
      sky+=vec3(1.,.74,.48)*(pow(facing,9000.)*3.+pow(facing,33.)*.16)*(1.-night)*(1.-rain);
      if(h>.015&&cloudLayer>.5){
        vec2 p=ray.xz/(h+.16)*.019+wind+vec2(clock*.00013,clock*.000048);
        float shape=texture2D(noiseMap,p).r*.60+texture2D(noiseMap,p*2.13).r*.28+texture2D(noiseMap,p*5.03).r*.12;
        float shadow=smoothstep(.48,.82,shape);
        float cover=smoothstep(.50-.17*rain,.70-.12*rain,shape)*smoothstep(.015,.14,h);
        vec3 cloud=mix(vec3(.95,.93,.87),vec3(.45,.55,.64),shadow);
        cloud=mix(cloud,vec3(.40,.46,.52),rain*.74)*(1.-night*.93);
        sky=mix(sky,cloud,cover);
      }
      sky=mix(sky,mix(horizon,vec3(.052,.065,.084),night),mist*.72*(1.-h*.6));
      gl_FragColor=vec4(sky,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  const mesh=new T.Mesh(new T.SphereGeometry(900,24,12),material);
  mesh.frustumCulled=false;mesh.renderOrder=-100;scene.add(mesh);
  return {update(camera,t,night,rain,fog,sunset,sun,cinematic){
    mesh.position.copy(camera.position);uniforms.clock.value=t;uniforms.night.value=night;
    uniforms.rain.value=rain;uniforms.mist.value=fog;uniforms.sunset.value=sunset;
    uniforms.sunDir.value.copy(sun);uniforms.cloudLayer.value=cinematic?0:1;
    uniforms.wind.value.set(camera.position.x*.000002,camera.position.z*.000002);
  },dispose(){mesh.removeFromParent();mesh.geometry.dispose();material.dispose();noise.dispose();}};
}
