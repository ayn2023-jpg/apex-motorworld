import * as THREE from './vendor/three.module.js';
import {clamp,random} from './data.js';

export function cycleLight(seconds){
  const angle=(seconds/720+.36)*Math.PI*2,elevation=Math.sin(angle);
  return {angle,day:THREE.MathUtils.smoothstep(elevation,-.12,.42),
    twilight:1-THREE.MathUtils.smoothstep(Math.abs(elevation),.03,.46)};
}

export function winterCover(depth,snow,dt){
  return clamp(depth+dt*(snow>0?snow*.021*(1-depth):-.009),0,1);
}

export function makeWinter(scene,quality,ground,canTrack){
  const amount={value:0},count=Math.min(1200,quality.rain),rng=random(71);
  const positions=new Float32Array(count*3);
  function scatter(i,initial){
    positions[i]=(rng()-.5)*82;positions[i+1]=initial?rng()*38-6:32;positions[i+2]=(rng()-.5)*82;
  }
  for(let i=0;i<positions.length;i+=3)scatter(i,true);
  const flakes=new THREE.BufferGeometry();
  const flakesData=new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage);
  flakes.setAttribute('position',flakesData);
  const snow=new THREE.Points(flakes,new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{strength:{value:0}},
    vertexShader:`void main(){vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_PointSize=clamp(34./max(1.,-p.z),1.,6.);}`,
    fragmentShader:`uniform float strength;void main(){float d=length(gl_PointCoord-.5)*2.;
      gl_FragColor=vec4(.90,.95,1.,strength*(1.-smoothstep(.20,1.,d)));}`
  }));
  snow.frustumCulled=false;snow.visible=false;scene.add(snow);

  const capacity=1900,stride=12,coords=new Float32Array(capacity*stride*3),uv=new Float32Array(capacity*stride*2);
  const tracks=new THREE.BufferGeometry(),trackData=new THREE.BufferAttribute(coords,3).setUsage(THREE.DynamicDrawUsage);
  tracks.setAttribute('position',trackData);
  for(let i=0;i<capacity;i++)uv.set([0,0,1,0,1,1,0,0,1,1,0,1,0,0,1,0,1,1,0,0,1,1,0,1],i*stride*2);
  tracks.setAttribute('uv',new THREE.BufferAttribute(uv,2));tracks.setDrawRange(0,0);
  const trackMat=new THREE.MeshBasicMaterial({color:0x606d79,transparent:true,depthWrite:false,side:THREE.DoubleSide,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  trackMat.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 treadUV;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\ntreadUV=uv;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 treadUV;')
      .replace('#include <color_fragment>',`#include <color_fragment>
        float edge=smoothstep(.0,.23,treadUV.x)*(1.-smoothstep(.77,1.,treadUV.x));
        float grooves=.72+.28*smoothstep(.23,.48,abs(fract(treadUV.y*5.+abs(treadUV.x-.5)*.85)-.5));
        diffuseColor.a*=edge*grooves;
      `);
  };
  const trail=new THREE.Mesh(tracks,trackMat);trail.frustumCulled=false;trail.visible=false;scene.add(trail);
  let cursor=0,used=0,last=null;
  function mark(state){
    if(!state||amount.value<.12||!canTrack(state.x,state.z)){last=null;return;}
    const {x,z,yaw}=state,dist=last?Math.hypot(last.x-x,last.z-z):Infinity;
    if(dist<.85)return;
    const next={x,z,yaw};
    if(last&&dist<8){
      const axle=(state.bodyWheelbase??2.6)*.48,across=(state.bodyWidth??1.8)*.39;
      let offset=cursor*stride*3;
      function point(p,w){
        const px=p.x+Math.cos(p.yaw)*w-Math.sin(p.yaw)*axle;
        const pz=p.z-Math.sin(p.yaw)*w-Math.cos(p.yaw)*axle;
        coords[offset++]=px;coords[offset++]=ground(px,pz)+.038;coords[offset++]=pz;
      }
      for(const side of [-1,1]){
        const w=across*side,left=w-.13,right=w+.13;
        point(last,left);point(last,right);point(next,right);
        point(last,left);point(next,right);point(next,left);
      }
      trackData.addUpdateRange(cursor*stride*3,stride*3);trackData.needsUpdate=true;
      cursor=(cursor+1)%capacity;used=Math.min(capacity,used+1);tracks.setDrawRange(0,used*stride);
    }
    last=next;
  }
  function update(camera,dt,weather,state){
    const strength=weather.snow??0;
    amount.value=winterCover(amount.value,strength,dt);
    snow.visible=strength>.03;trail.visible=amount.value>.12&&used>0;
    trackMat.opacity=clamp(amount.value*.71,0,.58);
    if(amount.value<=.03&&used){cursor=used=0;tracks.setDrawRange(0,0);}
    if(snow.visible){
      snow.position.copy(camera);snow.material.uniforms.strength.value=strength*.90;
      for(let i=0;i<positions.length;i+=3){
        positions[i]+=dt*(1.9+Math.sin(positions[i+1]*.31+i)*.87);positions[i+1]-=dt*(2.15+i%7*.27);
        if(positions[i+1]<-7||positions[i]>42)scatter(i,false);
      }
      flakesData.needsUpdate=true;
    }
    mark(state);
  }
  return {amount,update,breakTrail(){last=null;}};
}
