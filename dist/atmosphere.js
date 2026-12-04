import * as THREE from './vendor/three.module.js';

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

float hash(vec3 p) {
  p=fract(p*.1031);
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float noise3(vec3 p) {
  vec3 c=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(c),hash(c+vec3(1,0,0)),f.x),
                 mix(hash(c+vec3(0,1,0)),hash(c+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(c+vec3(0,0,1)),hash(c+vec3(1,0,1)),f.x),
                 mix(hash(c+vec3(0,1,1)),hash(c+1.),f.x),f.y),f.z);
}
float density(vec3 p,float y) {
  vec3 q=p*vec3(.00044,.0009,.00044)+vec3(clock*.002,0.,clock*.001);
  float slow=noise3(vec3(q.x*.37,9.4,q.z*.37));
  float macro=noise3(q)*.68+noise3(q*2.18+8.1)*.23+noise3(q*5.8-11.1)*.09;
  float cutoff=mix(.52,.33,storm)+(slow-.47)*.19;
  float shape=smoothstep(cutoff,cutoff+.23,macro);
  return shape*smoothstep(0.,.17,y)*(1.-smoothstep(.57,1.,y));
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
  if (ray.y>.014&&cameraPosition.y<3150.&&mist<.94) {
    float base=mix(1600.,670.,storm);
    float top=base+mix(1550.,1120.,storm);
    float nearT=max(0.,(base-cameraPosition.y)/ray.y);
    float farT=min(19000.,(top-cameraPosition.y)/ray.y);
    float segment=max(0.,farT-nearT)/float(CLOUD_SAMPLES);
    float rand=hash(floor(vec3(ray.xz*960.,30.)));
    float transmit=1.;
    vec3 accumulated=vec3(0.);
    vec3 ambient=mix(vec3(.69,.75,.82),vec3(.29,.34,.41),storm)*mix(1.,.20,night);
    vec3 silver=lightColor*mix(.55,.20,storm)*mix(1.,.19,night);
    for(int step=0;step<CLOUD_SAMPLES;step++){
      if(segment<=0.)break;
      vec3 p=cameraPosition+ray*(nearT+segment*(float(step)+.4+rand*.5));
      float h=(p.y-base)/(top-base);
      float d=density(p,h);
      if(d>.012){
        vec3 pSun=p+sunDir*310.;
        float ahead=density(pSun,(pSun.y-base)/(top-base));
        float selfShadow=exp(-ahead*3.5-d*.69);
        float a=1.-exp(-d*segment*mix(.0018,.0034,storm));
        vec3 c=ambient*mix(.61,1.25,h)+silver*selfShadow*(.51+pow(sunAngle,7.)*.53);
        accumulated+=c*a*transmit;
        transmit*=1.-a;
        if(transmit<.025) break;
      }
    }
    vec3 cover=accumulated+sky*transmit;
    sky=mix(sky,cover,smoothstep(.017,.18,elev));
  }
  float veil=mist*mix(.99,.43,smoothstep(.01,.68,elev));
  sky=mix(sky,horizon,veil);
  gl_FragColor=vec4(sky,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function makeSky(style,quality,night,radius=1950) {
  const uni={
    zenith:{value:new THREE.Color(style.sky[0])},horizon:{value:new THREE.Color(style.sky[1])},
    lightColor:{value:new THREE.Color(style.sky[2])},sunDir:{value:new THREE.Vector3(...style.sun).normalize()},
    clock:{value:0},storm:{value:0},mist:{value:0},night:{value:night?1:0},
  };
  const sky=new THREE.Mesh(new THREE.SphereGeometry(radius,28,14),new THREE.ShaderMaterial({
    uniforms:uni,defines:{CLOUD_SAMPLES:quality.clouds*4},side:THREE.BackSide,depthWrite:false,
    vertexShader:'varying vec3 rayDirection; void main(){rayDirection=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w;}',
    fragmentShader:cloudCode,
  }));
  sky.frustumCulled=false;
  sky.renderOrder=-100;
  return {sky,uni};
}
