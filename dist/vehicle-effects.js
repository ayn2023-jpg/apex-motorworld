import {exhaustSockets} from './powertrain.js';
import * as THREE from './vendor/three.module.js';
import { clamp, random } from './data.js';

export function makeVehicleEffects(scene,quality,visual) {
  const length=visual.size.length;
  const sockets=exhaustSockets(visual),mount=visual.body??visual.root,tip=new THREE.Vector3();
  let firing=0;
  const capacity=Math.round(320*quality.scenery);
  const particles=[];
  const pos=new Float32Array(capacity*3),alpha=new Float32Array(capacity),radius=new Float32Array(capacity),kind=new Float32Array(capacity);
  const geom=new THREE.BufferGeometry();
  for(const [name,array,n] of [['position',pos,3],['alpha',alpha,1],['radius',radius,1],['kind',kind,1]]){
    geom.setAttribute(name,new THREE.BufferAttribute(array,n).setUsage(THREE.DynamicDrawUsage));
  }
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{pixelScale:{value:560}},
    vertexShader:`attribute float alpha; attribute float radius; attribute float kind;
      varying vec2 info;
      uniform float pixelScale;
      void main(){
        vec4 v=modelViewMatrix*vec4(position,1.);
        gl_PointSize=clamp(radius*pixelScale/max(1.,-v.z),1.,120.);
        gl_Position=projectionMatrix*v;
        info=vec2(alpha,kind);
      }`,
    fragmentShader:`varying vec2 info;
      void main(){
        vec2 p=gl_PointCoord-.5;float d=length(p)*2.;
        float spark=step(1.5,info.y)*(1.-step(2.5,info.y));
        float falloff=pow(clamp(1.-d*d,0.,1.),mix(2.56,.82,spark));
        vec3 c=mix(vec3(.63,.69,.73),vec3(.77,.80,.82),step(.56,info.y));
        c=mix(c,mix(vec3(1.,.26,.031),vec3(1.75,.82,.3),falloff),spark);
        c=mix(c,vec3(.55,.35,.16),step(3.5,info.y)*(1.-step(4.5,info.y)));
        c=mix(c,vec3(.14,.15,.16),step(4.5,info.y));
        gl_FragColor=vec4(c,falloff*info.x);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh=new THREE.Points(geom,material);
  mesh.frustumCulled=false;mesh.visible=false;
  scene.add(mesh);
  const rng=random(165213);
  let last=-1,remainder=0,exhaust=0,splash=0,engine=0;
  function add(p) {
    if(particles.length>=capacity)particles.shift();
    particles.push({...p,age:0});
  }
  function update(position,state,dt,environment) {
    const fx=Math.sin(state.yaw),fz=Math.cos(state.yaw);
    const torque=state.throttle??0;
    if(environment.aircraft){
      engine+=dt*(state.crashed?Math.max(5,43-(state.crashAge??0)*3):state.flare>0?28:0);
      while(engine>=1){
        engine--;
        const side=rng()-.5;
        const spark=state.crashed&&state.v>9&&state.strike!=='Water impact'&&rng()>.66;
        add({x:position.x-fx*7+fz*side*10,y:position.y+1.08,z:position.z-fz*7-fx*side*10,
          vx:-fx*(1+rng()*8)+side*2,vy:1.1+rng()*2.7,vz:-fz*(1+rng()*8),life:spark?.2+rng()*.32:2.5+rng()*2.1,
          size:spark?.19+rng()*.17:.72+rng()*1.65,type:spark?2:state.crashed?5:1});
      }
    }else{
      if(state.impact&&state.impact.id!==last){
        const hit=state.impact;last=hit.id;
        const count=Math.round(3+hit.magnitude*20);
        for(let i=0;i<count;i++){
          const force=1.8+rng()*hit.speed*.83,angle=Math.atan2(hit.nz,hit.nx)+(rng()-.5)*2.38;
          add({x:hit.x+(rng()-.5)*.65,y:position.y+.37+rng()*.59,z:hit.z+(rng()-.5)*.65,
            vx:Math.cos(angle)*force,vy:1.1+rng()*4.1,vz:Math.sin(angle)*force,life:.17+rng()*.54,size:.041+rng()*.075,type:hit.kind==='wood'?4:2});
        }
      }
      const wet=environment.wet;
      const engineDamage=state.systems?.powertrain??0;
      if(engineDamage>.43&&state.flood<.36){
        engine+=dt*(engineDamage-.40)*(17+torque*21);
        while(engine>=1){
          engine--;
          const side=(rng()-.5)*.46,drift=1.05+Math.abs(state.v)*.21;
          add({x:position.x+fz*side+fx*length*.30,y:position.y+.56,z:position.z-fx*side+fz*length*.30,
            vx:-fx*drift+(rng()-.5)*.48,vy:.69+rng()*1.11,vz:-fz*drift+(rng()-.5)*.48,life:1.60+rng()*1.3,size:.11+rng()*.15,type:5});
        }
      }
      const smoke=(state.waterDepth>0?0:1)*Math.max(state.burnout*1.92,Math.max(0,state.slip-.12)*clamp(Math.abs(state.v)/15,0,1)*.58)*(1-wet*.50);
      remainder+=dt*smoke*95;
      while(remainder>=1){
        const side=rng()>.5?.84:-.84;
        add({x:position.x-fx*1.26+fz*side,y:position.y+.15,z:position.z-fz*1.26-fx*side,
          vx:-fx*(.64+rng()*3.6)+fz*(rng()-.5)*1.4,vy:.26+rng()*.54,vz:-fz*(.64+rng()*3.6),life:1.25+rng()*.95,size:.16+rng()*.19,type:1});
        remainder--;
      }
      const electric=environment.electric;
      exhaust+=!sockets.length||electric||state.flood>.51||state.rpm<400?0:dt*(4+torque*17)*(wet>.24?1.21:.75);
      while(exhaust>=1) {
        const v=1.1+torque*3.1+rng()*1.2;
        mount.updateWorldMatrix(true,false);
        tip.copy(sockets[firing++%sockets.length]).applyMatrix4(mount.matrixWorld);
        add({x:tip.x,y:tip.y,z:tip.z,
          vx:fx*(state.v*.74-v)+fz*(rng()-.5)*.22,vy:.08+rng()*.12,vz:fz*(state.v*.74-v),life:.35+rng()*.36,size:.041+rng()*.033,type:0});
        exhaust--;
      }
      if(state.waterDepth>0&&state.flood<.87) splash+=dt*Math.min(88,Math.abs(state.v)*18*clamp(state.waterDepth*2,0,1));
      while(splash>=1){
        splash--;
        const side=rng()>.5?1:-1,speed=Math.abs(state.v);
        add({x:position.x+fx*length*.42+fz*side*.92,y:state.road.y+.06,z:position.z+fz*length*.42-fx*side*.92,
          vx:fz*side*(.5+speed*.26)-fx*.5,vz:-fx*side*(.5+speed*.26)-fz*.5,vy:.63+rng()*Math.min(4.2,1+speed*.20),
          life:.37+rng()*.45,size:.076+rng()*.094,type:3});
      }
    }
    let n=0;
    for(const p of particles) {
      p.age+=dt;
      if(p.age>p.life) continue;
      if(p.type>=2&&p.type<5)p.vy-=dt*10.3;
      if(p.type===0){const drag=Math.exp(-dt*4.8);p.vx*=drag;p.vz*=drag;p.vy+=dt*.43;}
      p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;
      pos[n*3]=p.x-position.x;pos[n*3+1]=p.y-position.y;pos[n*3+2]=p.z-position.z;
      const t=p.age/p.life;
      alpha[n]=(p.type===5?.42:p.type>=2?(p.type===3?.48:.96):p.type===1?.36:.16)*(1-t);
      radius[n]=p.size+(p.type===2?0:p.type===5?p.size*2.4:p.type===1?p.size*3.8:.50)*t;
      kind[n]=p.type;
      particles[n++]=p;
    }
    particles.length=n;
    mesh.position.copy(position);mesh.visible=n>0;
    geom.setDrawRange(0,n);
    for(const attr of Object.values(geom.attributes))attr.needsUpdate=true;
  }
  return {update,dispose(){mesh.removeFromParent();geom.dispose();material.dispose();},resize(h){material.uniforms.pixelScale.value=h*.90;},
    reset(){last=-1;particles.length=0;remainder=exhaust=splash=engine=0;}};
}
