import {sweptHit} from './city-operations.js';
import {cityWalker} from './city-walker.js';
import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {fallBody} from './body-physics.js';
import {poseGear} from './aim-rig.js';
import {buildRangeModel,rangeGear} from './range-gear.js';


export function streetCast({scene,renderer,camera,course,audio,disposeScene,message,fx,struck}){
  const actors=[],loader=new GLTFLoader(),point=new T.Vector3(),box=new T.Box3();
  let density=1,wait=0,next=0,loading=false,disposed=false,voice=0;
  let space=null,previousLine=-1,hiding=false;
  const local=new T.Vector3(),body={collisionLength:.42,collisionWidth:.45,roadY:0};
  const data=()=>course.data?.usingSurvey?course.data.survey:course.data;
  function remove(a){if(a.seat)a.seat.occupied=false;if(a.gun){a.gun.userData.retired=true;a.gun.removeFromParent();disposeScene(a.gun);}a.root.removeFromParent();a.dispose();disposeScene(a.root);}
  let reused=0;
  const pool=[],frustum=new T.Frustum(),matrix=new T.Matrix4(),sphere=new T.Sphere(new T.Vector3(),1.55);
  const idle=()=>new Promise(resolve=>globalThis.requestIdleCallback?
    requestIdleCallback(()=>resolve(),{timeout:140}):setTimeout(resolve,0));
  function inView(x,y,z){
    if(!camera)return false;
    sphere.center.set(x,y+.97,z);
    return frustum.intersectsSphere(sphere);
  }
  function retire(a){
    if(a.seat)a.seat.occupied=false;
    a.seat=null;
    if(disposed||a.fall||a.gun){remove(a);return;}
    a.root.removeFromParent();
    pool.push(a);
    if(pool.length>14)remove(pool.shift());
  }
  async function acquire(){
    // Keep rotating through the full cast without decoding on every respawn.
    if(pool.length&&(pool.length>3||++reused%6!==0))return pool.shift();
    const i=next++%30,female=i%2===0;
    const file=(female?'Female':'Male')+'_Adult_'+String(1+Math.floor(i/2)).padStart(2,'0');
    const url=new URL('./assets/city/'+file+'.glb',import.meta.url);
    const response=await fetch(new Request(url));
    if(!response.ok)throw Error(file+' HTTP '+response.status);
    const bytes=await response.arrayBuffer();
    await idle();
    if(disposed)return;
    const model=await loader.parseAsync(bytes,'');
    if(renderer&&!disposed)await idle();
    const a=cityWalker(model.scene);
    a.index=i;a.female=female;a.fade={value:0};
    const maps=new Set();
    a.root.traverse(o=>{
      if(!o.isMesh)return;
      for(const m of [].concat(o.material)){
        if(m.map)maps.add(m.map);
        // Screen-door dissolve keeps depth writes and opaque draw ordering.
        m.onBeforeCompile=shader=>{
          shader.uniforms.coverageNPC=a.fade;
          shader.fragmentShader='uniform float coverageNPC;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>',
            '#include <alphatest_fragment>\nif(coverageNPC<1. && fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))>=coverageNPC)discard;');
        };
      }
    });
    if(renderer)for(const tex of maps){
      await idle();
      if(disposed)break;
      renderer.initTexture(tex);
    }
    return a;
  }
  function valid(x,z,y){
    if(space){
      space.root.worldToLocal(local.set(x,y,z));
      const {half,depth,objects,ramps}=space;
      if(Math.abs(local.x)>half-1.95||local.z>-.84||local.z< -depth+2.65)return false;
      const gap=space.void;
      if(gap&&Math.abs(local.x)<gap.gap+.32&&local.z<gap.front+.32&&local.z>gap.back-.32)return false;
      if(ramps.some(r=>Math.abs(local.x-r.x)<1.1&&local.z<r.start+.2&&local.z>r.start-r.run-.35))return false;
      return !objects.some(o=>Math.abs(local.x-o.x)<o.d/2+.29&&Math.abs(local.z-o.z)<o.w/2+.29);
    }
    const map=data();
    if(map?.getCell?.(x,z)!==3)return false;
    body.roadY=map.getHeight(x,z);
    return Math.abs(body.roadY-y)<1.6&&!course.blocked?.(x,z,0,body);
  }
  async function spawn(p){
    const map=data();
    if(!map?.getCell||!map.getHeight)return;
    const floor=space;
    loading=true;
    try{
      const a=await acquire();
      if(!a)return;
      if(disposed||hiding||map!==data()||floor!==space){retire(a);return;}
      const i=a.index;
      const seat=floor?.seats?.find(s=>!s.occupied&&!actors.some(a=>a.seat===s));
      let found=false,x,z,y;
      if(seat&&actors.length<5){
        floor.root.localToWorld(point.set(seat.x,0,seat.z));
        ({x,y,z}=point);found=true;
      }
      for(let j=0;!found&&j<56;j++){
        const side=i%2?-1:1;
        const f=floor?(Math.random()-.5)*Math.min(34,floor.depth):j<32&&camera&&i%3===0?-(6+Math.random()*18):camera?24+Math.min(15,Math.abs(p.v||0)*.52)+Math.random()*17:7+Math.random()*19;
        const l=side*(floor?(Math.random()-.5)*Math.min(floor.half*2,24):3+Math.random()*15)*(j%3?1:-1);
        x=p.x+f*Math.sin(p.yaw)+l*Math.cos(p.yaw);z=p.z+f*Math.cos(p.yaw)-l*Math.sin(p.yaw);
        if(Math.hypot(x-p.x,z-p.z)<3)continue;
        y=floor?floor.root.position.y:map.getHeight(x,z);
        if(!floor&&i%3===0&&j<32&&inView(x,y,z))continue;
        if(valid(x,z,y)&&!actors.some(a=>a.root.position.distanceToSquared(point.set(x,y,z))<9)){found=true;break;}
      }
      if(!found){retire(a);return;}
      const sitting=seat&&actors.length<5?seat:null;
      a.root.visible=true;a.root.rotation.set(0,0,0);a.strike=false;
      a.fade.value=camera?0:1;
      a.routeTime=0;a.blocked=0;a.history=[];a.trace=0;a.pause=0;a.elapsed=0;
      a.root.position.set(x,y,z);a.root.rotation.y=sitting?floor.root.rotation.y+sitting.yaw:p.yaw+(i%2?0:Math.PI);
      if(sitting){if(sitting.occupied){remove(a);return;}sitting.occupied=true;a.animate(1,0,true);}
      Object.assign(a,{seat:sitting,armed:!floor&&(i%6===1||i%13===5),cool:.67,life:2,yaw:a.root.rotation.y,mode:'walk',time:0,brave:i===7||i===5||Math.random()<.2,hit:0,pace:1.05+Math.random()*.54});
      actors.push(a);scene.add(a.root);
    }catch(err){console.warn('Pedestrian',err);}finally{loading=false;}
  }
  function shot(ray,p,maxDist=125){
    let hit=null,nearest=maxDist,speaker=null,dist=32;
    for(const a of actors){
      if(!a.root.visible||a.fall||a.fade.value<.32)continue;
      const v=a.root.position;
      box.min.set(v.x-.31,v.y,v.z-.31);box.max.set(v.x+.31,v.y+1.83,v.z+.31);
      if(!ray.intersectBox(box,point))continue;
      const d=point.distanceTo(ray.origin);
      if(d>=nearest)continue;
      let clear=true;
      for(let t=.5;!space&&t<d;t+=.55){
        ray.at(t,point);
        if(data().getCell(point.x,point.z)===5){clear=false;break;}
      }
      if(clear){nearest=d;hit=a;}
    }
    for(const a of actors){
      if(hiding||a.fall)continue;
      const d=Math.hypot(a.root.position.x-p.x,a.root.position.z-p.z);
      if(d>30&&a!==hit)continue;
      if(a.seat){
        const seat=a.seat;seat.occupied=false;a.seat=null;
        space.root.localToWorld(point.set(seat.x,0,seat.z+.82));
        a.root.position.copy(point);
      }
      a.routeTime=0;a.pause=0;
      a.mode=a.armed?'return':a.brave&&a!==hit?'fight':'flee';a.time=4+Math.random()*5;
      if(a===hit){
        a.hit=.58;a.life--;fx.spatter(a.root.position,a.root.position.y);
        if(a.life<=0){
          a.fall=fallBody(a,ray.direction,(x,z)=>space?space.root.position.y:T.MathUtils.clamp(data().getHeight(x,z),a.root.position.y-.22,a.root.position.y+.22));
          a.down=0;if(a.gun)a.gun.visible=false;
        }
      }
      if(d<dist||a===hit){speaker=a;dist=a===hit?0:d;}
    }
    if(speaker&&voice<=0){
      voice=2.5;
      const pool=speaker.mode==='fight'||speaker.mode==='return'?[0,1,5]:speaker===hit?[0,3,6]:[2,3,4,5,6,7];
      const choices=pool.filter(k=>k!==previousLine);
      previousLine=choices[Math.floor(Math.random()*choices.length)];
      audio.shout(speaker.female,previousLine);
    }
    return !!hit;
  }
  function update(dt,p,hide=false,interior=null){
    hiding=hide;
    if(space!==interior){
      actors.forEach(retire);actors.length=0;space=interior;wait=0;
    }
    if(camera){
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    let plansLeft=2;
    const capacity=space?(space.large?10:1):Math.round(14*density*density);
    wait-=dt;voice-=dt;
    if(!hide&&!loading&&wait<=0&&actors.length<capacity&&Math.abs(p.v)<39){wait=.48;spawn(p);}
    for(let i=actors.length-1;i>=0;i--){
      const a=actors[i],pos=a.root.position,dx=p.x-pos.x,dz=p.z-pos.z,d=Math.hypot(dx,dz);
      if((actors.length>capacity&&d>35&&!inView(pos.x,pos.y,pos.z))||d>85||d>63&&!inView(pos.x,pos.y,pos.z)){retire(a);actors.splice(i,1);continue;}
      const visible=inView(pos.x,pos.y,pos.z);
      if(camera&&!visible&&d>15&&a.mode==='walk'&&a.blocked>4){retire(a);actors.splice(i,1);continue;}
      a.root.visible=!hide&&(!camera||visible);
      a.fade.value=Math.min(1,a.fade.value+dt*2.6,1-T.MathUtils.smoothstep(d,69,85));
      a.elapsed+=dt;
      if(a.gun)a.gun.visible=false;
      if(hide)continue;
      if(a.seat){if(a.root.visible&&a.elapsed>.075){a.animate(a.elapsed,0,true);a.elapsed=0;}continue;}
      if(a.fall){
        a.fall(dt);a.down+=dt;
        if(a.down>.74&&!a.pooled){a.pooled=true;fx.spatter(a.arms[0][0].getWorldPosition(point),pos.y,true);}
        if(a.down>19){remove(a);actors.splice(i,1);}continue;
      }
      for(const arm of a.arms)arm[2].userData.grip?.forEach(finger=>finger.quaternion.identity());
      if(a.mode==='return'&&a.time>0&&p.onFoot&&d<31){
        a.time-=dt;a.cool-=dt;const yaw=Math.atan2(dx,dz),angle=yaw-a.root.rotation.y;
        a.root.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-11*dt));
        a.animate(dt,0,false);a.elapsed=0;
        if(!a.gun){a.gun=buildRangeModel(rangeGear[1]);scene.add(a.gun);}
        a.gun.visible=a.root.visible;poseGear(a,a.gun,1,1,0,a.cool>.96?.62:0);
        if(a.cool<=0){
          let clear=true;
          for(let t=.45;t<d;t+=.45)if(data().getCell(pos.x+dx*t/d,pos.z+dz*t/d)===5){clear=false;break;}
          a.cool=.91+Math.random()*.38;
          if(clear){fx.fire(a.gun,1,pos.y,false);audio.rangePulse(172);if(Math.random()<.78-d*.012)struck(14);}
        }
        continue;
      }
      if(a.mode==='return')a.mode='flee';
      a.time-=dt;a.hit=Math.max(0,a.hit-dt);
      if(a.time<=0)a.mode='walk';
      const fight=a.mode==='fight',walking=a.mode==='walk',punch=fight&&d<1.26;
      const desired=walking?a.yaw:Math.atan2(dx,dz)+(fight?0:Math.PI);
      const speed=punch||a.hit>.29?0:walking?a.pace:fight?3.28:4.46;
      let travel=0;
      a.routeTime-=dt;a.trace-=dt;a.pause-=dt;
      if(a.trace<=0&&walking){
        a.trace=1.8;
        if(!a.history.length||pos.distanceToSquared(a.history.at(-1))>1){
          a.history.push(pos.clone());
          if(a.history.length>8)a.history.shift();
        }
      }
      if(a.routeTime<=0&&a.pause<=0&&plansLeft>0){
        plansLeft--;
        const previous=a.yaw;
        let best=-Infinity,choice=previous;
        const avoid=a.blocked>.38;
        // Probe forward first. Only fan out at a real obstruction or a turn.
        for(let j=0;j<16;j++){
          const yaw=desired+(j%2?1:-1)*Math.ceil(j/2)*Math.PI/8;
          const u=Math.sin(yaw),v=Math.cos(yaw);
          let range=0;
          for(let t=.34;t<5.3;t+=.54){
            const x=pos.x+t*u,z=pos.z+t*v;
            if(!valid(x,z,pos.y))break;
            if(avoid&&t<1.8&&actors.some(b=>b!==a&&Math.hypot(x-b.root.position.x,z-b.root.position.z)<.66))break;
            range=t;
          }
          if(range<.33)continue;
          point.set(pos.x+u*Math.min(3,range),pos.y,pos.z+v*Math.min(3,range));
          const repeat=walking&&a.history.some(q=>q.distanceToSquared(point)<2.2);
          const score=range+Math.cos(yaw-desired)*(walking?2:5)+Math.cos(yaw-previous)*1.3-(repeat?4:0);
          if(score>best){best=score;choice=yaw;}
          if(j===0&&range>=4.6&&!repeat)break;
        }
        if(best===-Infinity||walking&&Math.cos(choice-previous)<-.72){
          a.pause=.55+Math.random()*.78;
          if(walking&&!visible&&camera&&d>14){retire(a);actors.splice(i,1);continue;}
        }
        a.yaw=choice;a.routeTime=(walking?1.62:.29)+Math.random()*.21;
      }
      const u=Math.sin(a.yaw),v=Math.cos(a.yaw),step=Math.min(dt,.1)*speed;
      const busy=actors.some(b=>b!==a&&Math.hypot(pos.x+u*.5-b.root.position.x,pos.z+v*.5-b.root.position.z)<.66);
      if(!busy&&a.pause<=0&&Math.cos(a.yaw-a.root.rotation.y)>.5&&!(d<1.15&&!punch&&u*dx+v*dz>0)&&valid(pos.x+u*step,pos.z+v*step,pos.y)){
        travel=speed;pos.x+=u*step;pos.z+=v*step;
        if(!space)pos.y=T.MathUtils.damp(pos.y,data().getHeight(pos.x,pos.z),18,dt);
        a.blocked=0;
      }else if(a.pause<=0&&speed>0){
        a.blocked+=dt;
        if(a.blocked>.42+(a.index%4)*.09){a.routeTime=Math.min(a.routeTime,.12);a.pause=.18+(a.index%3)*.08;}
      }
      const angle=a.yaw-a.root.rotation.y;
      a.root.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-11*dt));
      const reach=punch?Math.max(0,Math.sin(a.time*7)):0;
      if(reach>.9&&!a.strike){message('Struck · Move away',.68);audio.rangePulse(54);if(p.onFoot)struck(7);}
      a.strike=reach>.9;
      a.root.rotation.x=-.34*Math.sin(Math.PI*a.hit/.58);
      if(!camera||(visible&&(d<24||a.elapsed>.05))||!walking){
        a.animate(Math.min(.12,a.elapsed),travel,false,{reach});a.elapsed=0;
      }
    }
  }
  function impacts(cars,player,dt,offense){
    if(space||hiding)return;
    for(const a of actors){
      if(a.fall||a.seat||a.fade.value<.4)continue;
      const p=a.root.position;
      const v=player&&sweptHit(player,p,dt)?player:cars.find(n=>sweptHit(n,p,dt));
      if(!v)continue;
      const speed=v.v??v.speed,impulse=T.MathUtils.clamp(speed*.17,-3.6,3.6),y=p.y;
      a.fall=fallBody(a,new T.Vector3(Math.sin(v.yaw)*impulse,.25,Math.cos(v.yaw)*impulse),
        (x,z)=>T.MathUtils.clamp(data().getHeight(x,z),y-.32,y+.32));
      a.down=0;a.life=0;
      if(v===player){offense(Math.abs(speed)>9?2:1);v.v*=.94;}
      else v.speed*=.54;
      if(voice<=0){audio.shout(a.female,3);voice=2;}
    }
  }
  return {impacts,acquire,remove,clearBehind(x,z,y){return !actors.some(a=>Math.abs(a.root.position.y-y)<2&&Math.hypot(a.root.position.x-x,a.root.position.z-z)<1.75);},density(value){density=value;},update,shot,dispose(){disposed=true;actors.forEach(remove);pool.forEach(remove);pool.length=actors.length=0;}};
}
