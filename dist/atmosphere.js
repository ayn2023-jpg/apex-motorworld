import * as THREE from './vendor/three.module.js';

let volume;
export function cloudVolume(){
  if(volume)return volume;
  const t=volume=new THREE.Data3DTexture(new Uint8Array([119,116]),1,1,1);
  t.format=THREE.RGFormat;t.minFilter=t.magFilter=THREE.LinearFilter;
  t.wrapS=t.wrapT=t.wrapR=THREE.RepeatWrapping;t.needsUpdate=true;
  if(typeof document!=='undefined')fetch(new URL('./assets/gt-materials/sky-volume.bin',import.meta.url))
    .then(r=>r.arrayBuffer()).then(b=>{
      if(b.byteLength!==48**3*2)throw Error('Cloud density size');
      t.dispose();t.image={data:new Uint8Array(b),width:48,height:48,depth:48};t.needsUpdate=true;
    }).catch(e=>console.warn('Sky texture unavailable',e));
  return t;
}

const cloudCode=`
varying vec3 rayDirection;
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 lightColor;
uniform vec3 sunDir;
uniform float clock;
uniform float storm;
uniform float night;
uniform float mist;
uniform bool airPass;

float hash(vec3 p) {
  p=fract(p*.1031);
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
uniform highp sampler3D cloudField;
float density(vec3 p,float h) {
  vec3 q=p*vec3(.000087,.000158,.000087)+vec3(clock*.00083,0.,clock*.00032);
  vec2 a=texture(cloudField,q).rg;
  float erosion=texture(cloudField,q*3.17+vec3(.31,.27,clock*.00045)).g;
  float detail=texture(cloudField,q*8.64+vec3(clock*.00047,0.,0.)).g;
  float body=.70*a.r+.13*a.g+.11*erosion+.06*detail;
  float base=.492-.16*storm;
  return smoothstep(base,base+.16,body)*smoothstep(0.,.18,h)*(1.-smoothstep(.52,1.,h));
}
float hg(float mu,float g){
  return (1.-g*g)/pow(max(.045,1.+g*g-2.*g*mu),1.5);
}
void main() {
  vec3 ray=normalize(rayDirection);
  float elev=max(0.,ray.y);
  float sunAngle=max(0.,dot(ray,sunDir));
  vec3 sky=mix(horizon,zenith,pow(elev,.45));
  sky+=lightColor*pow(sunAngle,11.)*.072;
  sky+=lightColor*pow(sunAngle,night>.5?9600.:5100.)*mix(4.6,.58,storm);
  if (night>.5) {
    vec2 t=vec2(atan(ray.x,ray.z),ray.y)*720.;
    sky+=step(.99885,hash(vec3(floor(t),61.)))*smoothstep(.09,.66,elev)*.62;
  }
  if (!airPass&&abs(ray.y)>.012&&mist<.94) {
    float base=mix(1600.,670.,storm);
    float top=base+mix(1550.,1120.,storm);
    float nearT=max(0.,((ray.y>0.?base:top)-cameraPosition.y)/ray.y);
    float farT=min(19000.,((ray.y>0.?top:base)-cameraPosition.y)/ray.y);
    float segment=max(0.,farT-nearT)/float(CLOUD_SAMPLES);
    float rand=.38+.17*hash(floor(vec3(ray.xz*960.,30.)));
    float phase=.76*hg(dot(ray,sunDir),.60)+.24*hg(dot(ray,sunDir),-.22);
    float transmit=1.;
    vec3 accumulated=vec3(0.);
    vec3 ambient=mix(vec3(.69,.75,.82),vec3(.29,.34,.41),storm)*mix(1.,.20,night);
    vec3 silver=lightColor*mix(.55,.20,storm)*mix(1.,.19,night);
    for(int step=0;step<CLOUD_SAMPLES;step++){
      if(segment<=0.)break;
      vec3 p=cameraPosition+ray*(nearT+segment*(float(step)+.24+rand*.55));
      float h=(p.y-base)/(top-base);
      float d=density(p,h);
      if(d>.012){
        vec3 pSun=p+sunDir*310.;
        float ahead=density(pSun,(pSun.y-base)/(top-base));
        float selfShadow=exp(-ahead*1.76-d*.52-density(p+sunDir*630.,h+sunDir.y*630./(top-base))*.88);
        float a=1.-exp(-d*segment*mix(.0018,.0034,storm));
        vec3 c=ambient*mix(.57,1.13,h)+silver*selfShadow*(.66+.23*phase);
        accumulated+=c*a*transmit;
        transmit*=1.-a;
        if(transmit<.025) break;
      }
    }
    vec3 cover=accumulated+sky*transmit;
    sky=mix(sky,cover,smoothstep(.017,.16,abs(ray.y)));
  }
  float veil=mist*mix(.99,.43,smoothstep(.01,.68,elev));
  sky=mix(sky,horizon,veil);
  gl_FragColor=vec4(sky,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function makeSky(style,quality,night,radius=1950) {
  const uni={airPass:{value:false},cloudField:{value:cloudVolume()},
    zenith:{value:new THREE.Color(style.sky[0])},horizon:{value:new THREE.Color(style.sky[1])},
    lightColor:{value:new THREE.Color(style.sky[2])},sunDir:{value:new THREE.Vector3(...style.sun).normalize()},
    clock:{value:0},storm:{value:0},mist:{value:0},night:{value:night?1:0},
  };
  const sky=new THREE.Mesh(new THREE.SphereGeometry(radius,28,14),new THREE.ShaderMaterial({
    uniforms:uni,defines:{CLOUD_SAMPLES:Math.max(8,quality.clouds*4)},side:THREE.BackSide,depthWrite:false,
    vertexShader:'varying vec3 rayDirection; void main(){rayDirection=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w;}',
    fragmentShader:cloudCode,
  }));
  sky.frustumCulled=false;
  sky.renderOrder=100;
  return {sky,uni};
}
