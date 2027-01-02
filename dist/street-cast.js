import {sweptHit,vehicleOccupies} from './city-operations.js';
import {cityWalker} from './city-walker.js';
import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {model} from './city-models.js';
import {fallBody} from './body-physics.js';
import {poseGear} from './aim-rig.js';
import {buildRangeModel,rangeGear} from './range-gear.js';


import {sidewalks,crossing,work,clockOut} from './street-life.js';

export function streetCast({crowds=true,scene,renderer,camera,course,audio,disposeScene,message,fx,struck,report,firearms=true,stains=true}){
  let anchors=[],block='',cursor=0,survey=null,rescan=0,lobby=null;
  const actors=[],loader=new GLTFLoader(),point=new T.Vector3(),box=new T.Box3();
  let density=1,wait=0,next=0,loading=false,disposed=false,voice=0;
  let reportAt=0,space=null,previousLine=-1,hiding=false;
  const local=new T.Vector3(),body={collisionLength:.42,collisionWidth:.45,roadY:0};
  const data=()=>course.data?.usingSurvey?course.data.survey:course.data;
  const litter=[];
  function loose(a,drop=false){
    a.stopSpeech?.();a.itemKey=null;
    const obj=a.item;if(!obj)return;
    a.item=null;
    if(!drop||!obj.visible){obj.removeFromParent();return;}
    if(litter.length===32)litter.shift().obj.removeFromParent();
    litter.push({obj,floor:a.root.position.y,v:.54,x:Math.sin(a.yaw),z:Math.cos(a.yaw),life:12});
  }
  function carry(a){
    const key=a.itemKey={};
    model(a.index%2?'handheld/coffee_cup':'handheld/vintage_phone_receiver').then(src=>{
      if(!src||disposed||key!==a.itemKey)return;
      const obj=a.item=new T.Group();obj.add(src.scene.clone());
      obj.scale.setScalar((a.index%2?.115:.176)/Math.max(.001,src.size.x,src.size.y,src.size.z));
      obj.visible=false;scene.add(obj);
    });
  }
  function tickLitter(dt){
    for(let i=litter.length-1;i>=0;i--){
      const s=litter[i],o=s.obj;
      if((s.life-=dt)<=0){o.removeFromParent();litter.splice(i,1);continue;}
      if(s.rest)continue;
      const p=o.position;
      const x=p.x+dt*s.x,z=p.z+dt*s.z;
      if(valid(x,z,s.floor)){p.x=x;p.z=z;s.floor=data().getHeight(x,z);}
      p.y+=dt*(s.v-=9.81*dt);o.rotation.z=Math.min(Math.PI*.5,o.rotation.z+dt*4);
      if(p.y<=s.floor+.05){p.y=s.floor+.05;s.v*=-.18;s.x*=.45;s.z*=.45;s.rest=s.v<.21;}
    }
  }
  const pickups=[];
  function discard(g){g.userData.retired=true;g.removeFromParent();disposeScene(g);}
  function dropGear(a){
    if(!a.gun)return;
    if(pickups.length>=24)discard(pickups.shift());
    const g=a.gun;a.gun=null;a.armed=false;
    g.position.copy(a.root.position);g.position.y+=.052;
    g.rotation.set(0,a.yaw,Math.PI*.5);g.visible=true;pickups.push(g);
  }
  function pickup(p,take=false){
    if(!firearms||space)return false;
    const i=pickups.findIndex(g=>g.position.distanceToSquared(p)<2.1);
    if(i<0)return false;
    if(take)discard(pickups.splice(i,1)[0]);return true;
  }
  function setFirearms(value){
    firearms=value;
    if(!value){
      pickups.splice(0).forEach(discard);
      for(const a of actors){
        a.armed=false;
        if(a.mode==='return')a.mode=a.brave?'fight':'flee';
        if(a.gun){discard(a.gun);a.gun=null;}
      }
    }
  }
  const requests=new AbortController();
  function releaseSkin(root){
    const images=new Set();
    root.traverse(o=>{
      if(o.isMesh)for(const m of [].concat(o.material))if(m.map?.image)images.add(m.map.image);
    });
    disposeScene(root);
    for(const image of images)image.close?.();
  }
  function remove(a){loose(a);clockOut(a);if(a.seat)a.seat.occupied=false;if(a.gun){a.gun.userData.retired=true;a.gun.removeFromParent();disposeScene(a.gun);}a.root.removeFromParent();a.dispose();releaseSkin(a.root);}
  let warming=false,busyFrame=false,refillAt=0;
  // Decode spare rigs during idle intervals, never on the spawn path.
  async function replenish(){
    warming=true;
    try{
      await idle();
      if(disposed||!crowds)return;
      const a=await acquire(null,true);
      if(a){if(disposed)remove(a);else pool.push(a);}
    }catch(e){if(!disposed)console.warn('Pedestrian preload',e.message);}
    finally{warming=false;refillAt=performance.now()+(busyFrame?700:160);}
  }
  function setStains(enabled){
    stains=enabled;
    if(!enabled){
      for(const a of [...actors,...pool])a.stain.value=0;
      fx.clearStains?.();
    }
  }
  const pool=[],frustum=new T.Frustum(),matrix=new T.Matrix4(),sphere=new T.Sphere(new T.Vector3(),1.55);
  const idle=()=>new Promise(resolve=>globalThis.requestIdleCallback?
    requestIdleCallback(()=>resolve(),{timeout:140}):setTimeout(resolve,0));
  function inView(x,y,z){
    if(!camera)return false;
    sphere.center.set(x,y+.97,z);
    return frustum.intersectsSphere(sphere);
  }
  function retire(a){loose(a);
    clockOut(a);a.floor=a.cross=a.visiting=null;
    if(a.seat)a.seat.occupied=false;
    a.seat=null;
    if(disposed||a.fall||a.gun){remove(a);return;}
    a.root.removeFromParent();
    pool.push(a);
    if(pool.length>9)remove(pool.shift());
  }
  async function acquire(officerIndex,warm=false){
    // Keep rotating through the full cast without decoding on every respawn.
    if(!warm&&officerIndex==null&&pool.length)return pool.shift();
    const i=officerIndex??next++%30,female=i%2===0;
    const file=(female?'Female':'Male')+'_Adult_'+String(1+Math.floor(i/2)).padStart(2,'0');
    const url=new URL('./assets/city/'+file+'.glb',import.meta.url);
    const response=await fetch(new Request(url,{signal:requests.signal}));
    if(!response.ok)throw Error(file+' HTTP '+response.status);
    const bytes=await response.arrayBuffer();
    await idle();
    if(disposed)return;
    const model=await loader.parseAsync(bytes,'');
    if(renderer&&!disposed)await idle();
    if(disposed){releaseSkin(model.scene);return;}
    let a;
    try{
    a=cityWalker(model.scene);
    a.index=i;a.female=female;a.fade={value:0};a.stain={value:0};
    const maps=new Set();
    a.root.traverse(o=>{
      if(!o.isMesh)return;
      for(const m of [].concat(o.material)){
        if(m.map)maps.add(m.map);
        // Fade without moving screen-space discard dots.
        const uniform=officerIndex!=null&&/_body$/.test(m.name);
        m.transparent=true;m.depthWrite=true;
        m.customProgramCacheKey=()=>uniform?'patrol-navy-1':'street-fade-1';
        m.onBeforeCompile=shader=>{
          shader.uniforms.coverageNPC=a.fade;
          shader.uniforms.injury=a.stain;
          // Rest-space placement follows the shirt through skinning and recovery.
          shader.vertexShader='varying vec3 clothPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',
            '#include <begin_vertex>\nclothPosition=position;');
          shader.fragmentShader='varying vec3 clothPosition;uniform float injury;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
            #include <color_fragment>
            ${uniform?`
            vec3 p=clothPosition;
            float fabric=dot(diffuseColor.rgb,vec3(.21,.72,.07));
            float torso=step(abs(p.x),.22);
            float cuff=1.-smoothstep(.47,.54,abs(p.x));
            vec3 navy=mix(vec3(.014,.025,.049),vec3(.023,.062,.129),smoothstep(.91,1.,p.y));
            diffuseColor.rgb=mix(diffuseColor.rgb,navy*(.56+fabric*1.8),cuff);
            if(torso>.5){
              if(abs(p.y-.94)<.036)diffuseColor.rgb=vec3(.009,.013,.021);
              if(abs(p.y-.94)<.021&&abs(p.x)<.04&&p.z>.05)diffuseColor.rgb=vec3(.46,.38,.19);
              if(p.z>.04&&abs(p.x)<.006&&p.y>.99&&p.y<1.42)diffuseColor.rgb=vec3(.007);
              if(p.z>.04&&abs(p.y-1.226)<.009&&abs(abs(p.x)-.096)<.055)diffuseColor.rgb=vec3(.008,.018,.039);
              if(p.z>.04){
                vec2 shield=(p.xy-vec2(.093,1.30))*vec2(32.,25.);
                if(abs(shield.y)<1. && abs(shield.x)<min(.96,.99+min(shield.y+.1,0.)*.92)){
                  float rim=step(.67,max(abs(shield.y),abs(shield.x)-min(0.,shield.y)*.9));
                  diffuseColor.rgb=mix(vec3(.085,.14,.22),vec3(.96,.6,.11),max(rim,1.-step(.4,length(shield))));
                }
                if(abs(p.x+.09)<.038&&abs(p.y-1.27)<.009)diffuseColor.rgb=vec3(.83,.72,.45);
                if(abs(p.x)<.008&&fract((p.y-1.)*12.)<.15&&p.y>1.&&p.y<1.39)diffuseColor.rgb=vec3(.41);
              }
            }`:''}
            if(injury>0.){
              vec2 uv=clothPosition.xy-vec2(.098*sin(injury*19.),1.15+.1*cos(injury*13.));
              float edge=sin(uv.x*112.+injury)*sin(uv.y*143.)*.016+.013*cos(uv.x*76.+uv.y*46.);
              float mark=1.-smoothstep(.061,.117,length(uv*vec2(1.08,.78))+edge);
              diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.21,.02,.018)+vec3(.05,.002,.001),mark*.89);
            }`);
          shader.fragmentShader='uniform float coverageNPC;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>',
            '#include <alphatest_fragment>\nif(coverageNPC<.015)discard; diffuseColor.a*=coverageNPC;');
        };
      }
    });
    if(renderer)for(const tex of maps){
      // These skins belong to individual pedestrians. Bound decoded GPU
      // storage independently of the original full-resolution GLBs on disk.
      const source=tex.image,cap=busyFrame||density<.85?512:1024;
      const ratio=cap/Math.max(source.width,source.height);
      if(ratio<1&&!disposed&&globalThis.createImageBitmap){
        const bitmap=await createImageBitmap(source,{resizeWidth:Math.max(1,Math.round(source.width*ratio)),
          resizeHeight:Math.max(1,Math.round(source.height*ratio)),resizeQuality:'high'});
        tex.image=bitmap;tex.needsUpdate=true;source.close?.();
      }
      if(!disposed&&globalThis.requestAnimationFrame)await new Promise(resolve=>requestAnimationFrame(resolve));
      await idle();
      if(disposed||renderer.getContext?.()?.isContextLost?.()){remove(a);return;}
      renderer.initTexture(tex);
    }
    return a;
    }catch(error){
      if(a)remove(a);else releaseSkin(model.scene);
      throw error;
    }
  }
  let parked=null,neighbors=[];
  function clearStreet(x,z,y){
    if(parked&&vehicleOccupies(parked,x,z,y))return false;
    for(const car of neighbors)if(vehicleOccupies(car,x,z,y))return false;
    return true;
  }
  function valid(x,z,y,space=null){
    if(space){
      space.root.worldToLocal(local.set(x,y,z));
      const {half,depth,objects,ramps}=space;
      if(Math.abs(local.x)>half-1.95||local.z>-.84||local.z< -depth+2.65)return false;
      const gap=space.void;
      if(gap&&Math.abs(local.x)<gap.gap+.32&&local.z<gap.front+.32&&local.z>gap.back-.32&&(gap.bridge==null||Math.abs(local.z-gap.bridge)>1.06))return false;
      if(ramps.some(r=>Math.abs(local.x-r.x)<1.1&&local.z<r.start+.2&&local.z>r.start-r.run-.35))return false;
      return !objects.some(o=>Math.abs(local.x-o.x)<o.d/2+.29&&Math.abs(local.z-o.z)<o.w/2+.29);
    }
    const map=data();
    if(map?.getCell?.(x,z)!==3)return false;
    body.roadY=map.getHeight(x,z);
    return Math.abs(body.roadY-y)<1.6&&clearStreet(x,z,y)&&!course.blocked?.(x,z,0,body);
  }
  async function spawn(p,floor=space){
    const map=data();
    if(!map?.getCell||!map.getHeight)return;
    let anchor;
    if(camera&&!floor){
      let best=-Infinity;
      for(let j=0;j<anchors.length;j++){
        const q=anchors[cursor++%anchors.length];
        const dist=Math.hypot(p.x-q.x,p.z-q.z);
        const visible=inView(q.x,q.y,q.z);
        if(dist<10||dist>63||visible)continue;
        const score=-Math.abs(dist-21);
        if(score<=best)continue;
        if(actors.some(a=>Math.hypot(a.root.position.x-q.x,a.root.position.z-q.z)<5))continue;
        if(!valid(q.x,q.z,q.y))continue;
        anchor=q;best=score;
      }
      if(!anchor)return;
    }
    loading=true;
    try{
      const a=camera?pool.shift():await acquire();
      if(!a)return;
      if(disposed||hiding||map!==data()||floor!==space&&(!floor||floor!==lobby)||floor?.root.userData.retired){retire(a);return;}
      const i=a.index;
      const hidden=j=>{
        if(!camera)return true;
        floor.root.localToWorld(point.set(j.x,0,j.z));
        return !inView(point.x,point.y,point.z);
      };
      const job=floor?.jobs?.find(j=>!j.occupied&&hidden(j));
      const seat=floor?.seats?.find(s=>!s.occupied&&hidden(s)&&!actors.some(a=>a.seat===s));
      let found=false,x,z,y;
      const sitting=!job&&seat&&actors.filter(n=>n.floor===floor&&n.seat).length<5?seat:null;
      if(anchor){
        ({x,y,z}=anchor);found=valid(x,z,y)&&Math.hypot(x-p.x,z-p.z)>7;
        if(!found){retire(a);return;}
      }else if(job){
        floor.root.localToWorld(point.set(job.x,0,job.z));
        ({x,y,z}=point);found=true;job.occupied=true;
      }else if(sitting){
        floor.root.localToWorld(point.set(seat.x,0,seat.z));
        ({x,y,z}=point);found=true;
      }
      for(let j=0;!found&&j<56;j++){
        if(floor){
          if(floor!==space)break;
          floor.root.localToWorld(point.set((Math.random()*2-1)*(floor.half-2),0,-1.5-Math.random()*(floor.depth-5)));
          ({x,y,z}=point);
          found=!inView(x,y,z)&&Math.hypot(x-p.x,z-p.z)>3&&valid(x,z,y,floor)&&!actors.some(b=>b.root.position.distanceToSquared(point)<4);
          continue;
        }
        const side=i%2?-1:1;
        const f=7+Math.random()*19;
        const l=side*(3+Math.random()*15)*(j%3?1:-1);
        x=p.x+f*Math.sin(p.yaw)+l*Math.cos(p.yaw);z=p.z+f*Math.cos(p.yaw)-l*Math.sin(p.yaw);
        if(Math.hypot(x-p.x,z-p.z)<3)continue;
        y=map.getHeight(x,z);
        if(valid(x,z,y)&&!actors.some(a=>a.root.position.distanceToSquared(point.set(x,y,z))<9)){found=true;break;}
      }
      if(!found||inView(x,y,z)){if(job)job.occupied=false;retire(a);return;}
      a.job=job;a.floor=floor;a.shift=i*.79;a.cooldown=0;
      a.root.visible=true;a.root.rotation.set(0,0,0);a.strike=false;
      a.stain.value=0;a.landed=false;a.fade.value=camera?0:1;
      a.routeTime=0;a.blocked=0;a.history=[];a.trace=0;a.pause=0;a.elapsed=0;
      a.root.position.set(x,y,z);a.root.rotation.y=job||sitting?floor.root.rotation.y+(job||sitting).yaw:anchor?.yaw??((floor?.root.rotation.y??p.yaw)+(i%2?0:Math.PI));
      if(sitting){if(sitting.occupied){remove(a);return;}sitting.occupied=true;a.animate(1,0,true);}
      Object.assign(a,{seat:sitting,armed:firearms&&!floor&&(i%6===1||i%13===5),cool:.67,life:2,yaw:a.root.rotation.y,mode:'walk',time:0,brave:i===7||i===5||Math.random()<.2,hit:0,pace:1.05+Math.random()*.54});
      actors.push(a);scene.add(a.root);if(camera&&!floor&&!a.armed&&i%3===0)carry(a);
    }catch(err){if(!disposed)console.warn('Pedestrian',err);}finally{loading=false;}
  }
  function shot(ray,p,maxDist=125,melee=false){
    let hit=null,nearest=maxDist,speaker=null,dist=32;
    for(const a of actors){
      if(a.floor!==space||!a.root.visible||a.fall||a.fade.value<.32)continue;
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
      if(hiding||a.fall||a.floor!==space)continue;
      const d=Math.hypot(a.root.position.x-p.x,a.root.position.z-p.z);
      if(d>(melee?5:30)&&a!==hit)continue;
      loose(a,true);clockOut(a);a.cross=a.visiting=null;
      if(a.seat){
        const seat=a.seat;seat.occupied=false;a.seat=null;
        space.root.localToWorld(point.set(seat.x,0,seat.z+.82));
        a.root.position.copy(point);
      }
      a.routeTime=0;a.pause=0;
      if(report&&a!==hit&&!a.armed&&!a.brave&&a.index%3===0&&performance.now()>reportAt){
        reportAt=performance.now()+12000;report();message('Witness calling police',1.8);
      }
      a.mode=a.armed?'return':a.brave&&a!==hit?'fight':'flee';a.time=4+Math.random()*5;a.urgency=.84+Math.random()*.32;a.evade=(Math.random()-.5)*1.25;
      if(a===hit){
        a.hit=.58;a.life--;a.stain.value=stains?1+a.index/30:0;fx.impact(a.root.position,a.root.position.y,false,!!space,stains);
        if(a.life<=0){
          a.fall=fallBody(a,ray.direction,(x,z)=>space?space.root.position.y:T.MathUtils.clamp(data().getHeight(x,z),a.root.position.y-.22,a.root.position.y+.22));
          a.down=0;dropGear(a);
        }
      }
      if(d<dist||a===hit){speaker=a;dist=a===hit?0:d;}
    }
    if(speaker&&voice<=0){
      voice=2.5;
      const pool=speaker.mode==='fight'||speaker.mode==='return'?[0,1,5]:speaker===hit?[0,3,6]:[2,3,4,5,6,7];
      const choices=pool.filter(k=>k!==previousLine);
      previousLine=choices[Math.floor(Math.random()*choices.length)];
      audio.shout(speaker.female,previousLine,speaker);
    }
    return !!hit;
  }
  function update(dt,p,hide=false,interior=null,preview=null,cars=[],playerCar=null){
    if(!crowds)return;
    parked=playerCar;neighbors=cars;
    hiding=hide;lobby=preview;tickLitter(Math.min(.065,dt));
    const map=data();
    if(camera&&!interior&&!hide&&map?.getCell&&map.getHeight){
      const stride=Math.abs(p.v)>23?32:16;
      const key=stride+':'+Math.floor(p.x/stride)+','+Math.floor(p.z/stride);
      rescan-=dt;
      if(key!==block||survey!==map||rescan<0){
        block=key;survey=map;rescan=anchors.length?4:1;
        anchors=sidewalks(map,p,valid);
      }
    }
    if(space!==interior){
      for(let i=actors.length-1;i>=0;i--){
        const a=actors[i];
        if(a.floor===interior||camera&&(a.floor&&a.floor===preview||!a.floor&&interior?.floor===1))continue;
        retire(a);actors.splice(i,1);
      }
      space=interior;wait=0;
    }
    if(camera){
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    let plansLeft=2;
    const streetLimit=Math.round((camera?Math.min(26,6+anchors.length*.63):14)*density*Math.max(.7,density));
    const capacity=space?(space.large?Math.round((space.kind==='mall'?15:10)*Math.max(.55,density)):1):streetLimit;
    busyFrame=!!camera&&(dt>.04||Math.abs(p.v)>15);
    if(camera&&!hide&&!warming&&pool.length<(busyFrame?2:4)&&actors.length+pool.length<capacity+6&&performance.now()>=refillAt)replenish();
    let retireBudget=2;
    wait-=dt;voice-=dt;
    if(!hide&&!loading&&(!camera||pool.length)&&wait<=(busyFrame&&!pool.length?-.5:0)&&(camera||Math.abs(p.v)<39)){
      const count=actors.reduce((n,a)=>n+(a.floor===space),0);
      const staff=lobby&&count>=3&&(lobby.jobs?.some(j=>!j.occupied)||lobby.seats?.some(s=>!s.occupied)&&!actors.some(a=>a.floor===lobby));
      wait=camera?(pool.length ? .17 : .34):.48;
      if(staff||count<capacity)spawn(p,staff?lobby:space);
    }
    for(let i=actors.length-1;i>=0;i--){
      const a=actors[i],pos=a.root.position,dx=p.x-pos.x,dz=p.z-pos.z,d=Math.hypot(dx,dz);
      if(a.floor&&a.floor!==space&&a.floor!==lobby){retire(a);actors.splice(i,1);continue;}
      if(retireBudget>0&&(!a.floor&&actors.length>streetLimit+3&&d>35||d>63)&&!inView(pos.x,pos.y,pos.z)){retireBudget--;retire(a);actors.splice(i,1);continue;}
      const visible=inView(pos.x,pos.y,pos.z);
      if(retireBudget>0&&camera&&!visible&&d>15&&a.mode==='walk'&&a.blocked>4){retireBudget--;retire(a);actors.splice(i,1);continue;}
      a.root.visible=!hide&&(!camera||visible);
      a.fade.value=Math.min(1,a.fade.value+dt*2.6,1-T.MathUtils.smoothstep(d,69,85));
      a.elapsed+=dt;
      if(a.item){
        a.item.visible=a.root.visible&&a.fade.value>.5;
        if(a.item.visible){a.arms[0][2].getWorldPosition(a.item.position);a.item.position.y-=.074;a.item.rotation.y=a.yaw;}
      }
      if(a.gun)a.gun.visible=false;
      if(hide)continue;
      if(a.job){
        if(a.root.visible&&a.elapsed>.035)work(a,Math.min(a.elapsed,.12),point);
        continue;
      }
      if(a.seat){if(a.root.visible&&a.elapsed>.075){a.animate(a.elapsed,0,true);a.elapsed=0;}continue;}
      if(a.fall){
        a.down+=dt;
        if(a.recovery&&a.down>2.4){
          const t=T.MathUtils.smoothstep(a.down,2.4,3.48);
          for(const r of a.recovery){
            r.start??=[r.b.position.clone(),r.b.quaternion.clone()];
            r.b.position.lerpVectors(r.start[0],r.p,t);
            r.b.quaternion.slerpQuaternions(r.start[1],r.q,t);
          }
          if(t>=1){a.fall=a.recovery=null;a.elapsed=0;a.life=1;a.mode='flee';a.time=4;a.urgency=1;a.evade=0;}
          continue;
        }
        a.fall(dt);
        if((a.grounded||(!a.recovery&&a.down>.74))&&!a.landed){a.landed=true;fx.impact(pos,pos.y,true,!!a.floor,stains&&!!a.stain.value);}
        if(a.down>19&&!visible&&retireBudget>0){retireBudget--;remove(a);actors.splice(i,1);}continue;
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
      const door=lobby?.site;
      a.cooldown-=dt;
      if(a.visiting&&a.visiting!==lobby)a.visiting=null;
      if(walking&&!a.floor&&door&&!a.cross&&a.index%3===0&&a.cooldown<0){
        const ox=pos.x-door.x,oz=pos.z-door.z;
        const side=ox*door.nz-oz*door.nx,front=ox*door.nx+oz*door.nz;
        if(Math.abs(side)<.76&&front>.1&&front<3.6&&Math.abs(door.y-pos.y)<.5){
          a.visiting=lobby;
          a.yaw=Math.atan2(-door.nx,-door.nz);
        }
      }
      if(a.visiting){
        door.passing=performance.now()+700;
        const t=(pos.x-door.x)*door.nx+(pos.z-door.z)*door.nz;
        if(t< -1.32){a.floor=lobby;a.visiting=null;a.routeTime=0;a.armed=false;pos.y=door.y;}
      }
      if(a.cross&&Math.hypot(a.cross.x-pos.x,a.cross.z-pos.z)<.16){
        a.cross=null;a.cooldown=14;a.routeTime=0;
      }
      const desired=walking?a.yaw:Math.atan2(dx,dz)+(fight?Math.min(1,Math.max(0,d-1.4))*.36:Math.PI)+(a.evade||0)*Math.min(1,Math.max(0,d-1.4));
      const speed=punch||a.hit>.29?0:a.cross?2.08:walking?a.pace:(fight?3.28:4.46)*(a.urgency||1);
      let travel=0;
      a.routeTime-=dt;a.trace-=dt;a.pause-=dt;
      if(a.trace<=0&&walking){
        a.trace=1.8;
        if(!a.history.length||pos.distanceToSquared(a.history.at(-1))>1){
          a.history.push(pos.clone());
          if(a.history.length>16)a.history.shift();
          if(a.history.length>6&&a.history.slice(0,-5).some(v=>v.distanceToSquared(pos)<3)){
            a.routeTime=0;
            if(retireBudget>0&&!visible&&camera&&d>9){retireBudget--;retire(a);actors.splice(i,1);continue;}
          }
        }
      }
      if(camera&&walking&&!a.floor&&!a.visiting&&!a.cross&&a.cooldown<=0&&a.routeTime<=0&&plansLeft>0){
        a.cooldown=1.4;
        a.cross=crossing(map,pos,a.yaw,cars,p,valid);
      }
      if(!a.cross&&!a.visiting&&a.routeTime<=0&&a.pause<=0&&plansLeft>0){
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
            if(!valid(x,z,pos.y,a.floor))break;
            if(avoid&&t<1.8&&actors.some(b=>b!==a&&Math.hypot(x-b.root.position.x,z-b.root.position.z)<.66))break;
            range=t;
          }
          if(range<.33)continue;
          point.set(pos.x+u*Math.min(3,range),pos.y,pos.z+v*Math.min(3,range));
          const repeat=walking&&a.history.some(q=>q.distanceToSquared(point)<2.2);
          const score=range+Math.cos(yaw-desired)*(walking?2:5)+Math.cos(yaw-previous)*1.3-(repeat?9:0);
          if(score>best){best=score;choice=yaw;}
          if(j===0&&range>=4.6&&!repeat)break;
        }
        if(best===-Infinity||walking&&Math.cos(choice-previous)<-.72){
          a.pause=.55+Math.random()*.78;
          if(retireBudget>0&&walking&&!visible&&camera&&d>14){retireBudget--;retire(a);actors.splice(i,1);continue;}
        }
        a.yaw=choice;a.routeTime=(walking?1.62:.29)+Math.random()*.21;
      }
      const u=Math.sin(a.yaw),v=Math.cos(a.yaw),step=Math.min(dt,.1)*speed;
      const peer=actors.find(b=>b!==a&&b.floor===a.floor&&!b.fall&&Math.hypot(pos.x+u*.53-b.root.position.x,pos.z+v*.53-b.root.position.z)<.68);
      const busy=!!peer;
      if(peer&&!a.cross&&!a.visiting&&speed>0&&a.pause<=0){
        const same=Math.cos(peer.yaw-a.yaw)>.2;
        const side=same?(a.index<peer.index?-1:1):1;
        const x=pos.x+side*v*step*.65,z=pos.z-side*u*step*.65;
        if(valid(x,z,pos.y,a.floor)&&!actors.some(b=>b!==a&&b.floor===a.floor&&
          Math.hypot(x-b.root.position.x,z-b.root.position.z)<Math.min(.55,pos.distanceTo(b.root.position)))){
          pos.x=x;pos.z=z;travel=speed*.65;a.blocked=0;
        }
      }
      if(!busy&&a.pause<=0&&Math.cos(a.yaw-a.root.rotation.y)>.5&&!(d<1.15&&!punch&&u*dx+v*dz>0)&&((a.cross||a.visiting)?clearStreet(pos.x+u*step,pos.z+v*step,pos.y)&&(a.visiting||!course.blocked?.(pos.x+u*step,pos.z+v*step,a.yaw,{...body,roadY:pos.y})):valid(pos.x+u*step,pos.z+v*step,pos.y,a.floor))){
        travel=speed;pos.x+=u*step;pos.z+=v*step;
        if(!a.floor)pos.y=T.MathUtils.damp(pos.y,a.visiting?door.y:map.getHeight(pos.x,pos.z),18,dt);
        a.blocked=0;
      }else if(a.pause<=0&&speed>0){
        a.blocked+=dt;
        if(a.blocked>.42+(a.index%4)*.09){a.routeTime=Math.min(a.routeTime,.12);a.pause=.18+(a.index%3)*.08;}
      }
      const angle=a.yaw-a.root.rotation.y;
      a.root.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-11*dt));
      const reach=punch?Math.max(0,Math.sin(a.time*7*(a.urgency||1))):0;
      if(reach>.9&&!a.strike){message('Struck · Move away',.68);audio.rangePulse(54);if(p.onFoot)struck(7);}
      a.strike=reach>.9;
      a.root.rotation.x=-.34*Math.sin(Math.PI*a.hit/.58);
      if(!camera||(visible&&(d<24||a.elapsed>.05))||!walking){
        a.animate(Math.min(.12,a.elapsed),travel,false,{reach});a.elapsed=0;
      }
    }
  }
  function impacts(cars,player,dt,offense,glass){
    if(space||hiding)return;
    for(const a of actors){
      if(a.floor||a.fall||a.seat||a.fade.value<.4)continue;
      const p=a.root.position;
      const v=player&&sweptHit(player,p,dt)?player:cars.find(n=>sweptHit(n,p,dt));
      if(!v)continue;
      const speed=v.v??v.speed,y=p.y;
      const mass=T.MathUtils.clamp(v.mass||v.profile?.mass||1500,350,12000);
      const forward=Math.sin(v.yaw),right=Math.cos(v.yaw);
      const offset=(p.x-v.x)*right-(p.z-v.z)*forward;
      const lateral=T.MathUtils.clamp(offset/(v.bodyWidth||1.86),-.55,.55);
      const impulse=T.MathUtils.clamp(speed*.56*mass/(mass+76)*(1-.64*Math.abs(lateral)),-13,13);
      const glance=lateral*Math.abs(impulse)*.62+(v.lateral||0)*.32;
      dropGear(a);loose(a,true);clockOut(a);a.cross=a.visiting=null;
      a.recovery=[];
      a.root.traverse(b=>{if(b.isBone)a.recovery.push({b,p:b.position.clone(),q:b.quaternion.clone()});});
      a.fall=fallBody(a,new T.Vector3(forward*impulse+right*glance,Math.min(5.8,Math.abs(impulse)*.44),right*impulse-forward*glance),
        (x,z)=>T.MathUtils.clamp(data().getHeight(x,z),y-1.6,y+1.6),
        (x,z,h)=>course.solidAt?.(x,z,h,v.yaw)??data().getCell(x,z)===5,glass);
      a.landed=false;a.stain.value=stains&&Math.abs(speed)>6?1+a.index/30:0;
      fx.impact(p,y,false,false,!!a.stain.value);
      a.down=0;a.life=0;
      if(v===player){offense(Math.abs(speed)>9?2:1);v.v*=.94;}
      else v.speed*=.54;
      if(voice<=0){audio.shout(a.female,3,a);voice=2;}
    }
  }
  async function preload(reserve=6){
    if(!crowds||!camera)return;
    while(pool.length<reserve&&!disposed){
      try{
        const a=await acquire(null,true);
        if(!a)break;
        if(disposed){remove(a);break;}
        pool.push(a);
      }catch(e){console.warn('Pedestrian preload',e);break;}
    }
    return pool.map(a=>a.root);
  }
  return {preload,setStains,setFirearms,pickup,impacts,acquire,remove,clearBehind(x,z,y){return !actors.some(a=>Math.abs(a.root.position.y-y)<2&&Math.hypot(a.root.position.x-x,a.root.position.z-z)<1.75);},density(value){density=value;},update,shot,dispose(){disposed=true;requests.abort();setFirearms(false);litter.splice(0).forEach(s=>s.obj.removeFromParent());actors.forEach(remove);pool.forEach(remove);pool.length=actors.length=0;}};
}
