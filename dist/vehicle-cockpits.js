import * as THREE from './vendor/three.module.js';
import {buildConsole} from './cabin.js?v=31';
import {clamp} from './data.js';

export function smoothSteeringWheel(previous,target,dt){
  return previous+(target-previous)*-Math.expm1(-Math.max(0,dt)*(Math.abs(target)<.012?9.5:18));
}

export function steeringWheel(parent,origin,style,sport){
  const wheel=new THREE.Group();
  const leather=new THREE.MeshPhysicalMaterial({color:style.premium?style.leather:style.base,roughness:style.premium?.57:.78,sheen:.65,sheenRoughness:.76,sheenColor:new THREE.Color(style.premium?0x666362:0x343940)});
  const alloy=new THREE.MeshStandardMaterial({color:style.starlight?0xb18c58:0x879399,metalness:.67,roughness:.32});
  const trim=new THREE.MeshStandardMaterial({color:0x2c3237,roughness:.55});
  const radius=style.radius??.155,flat=style.flat??.151;
  const points=Array.from({length:72},(_,i)=>{
    const a=i/72*Math.PI*2;
    const x=Math.cos(a),y=Math.sin(a);
    if(style.formula)return new THREE.Vector3(Math.sign(x)*Math.abs(x)**.52*radius,Math.sign(y)*Math.abs(y)**.53*.081,0);
    const floor=-flat,k=.022;
    const curve=(y*radius+floor+Math.sqrt((y*radius-floor)**2+k*k))*.5;
    return new THREE.Vector3(x*radius,curve,0);
  });
  const rim=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points,true),120,style.premium?.020:.016,16,true),leather);
  wheel.add(rim);
  function panel(x,y,width,height,depth,angle,material,z=0){
    const bevel=Math.min(width,height,depth)*.24,halfW=width*.5-bevel,halfH=height*.5-bevel;
    const outline=new THREE.Shape();
    outline.moveTo(-halfW,-halfH);outline.lineTo(halfW,-halfH);outline.lineTo(halfW,halfH);
    outline.lineTo(-halfW,halfH);outline.closePath();
    const geometry=new THREE.ExtrudeGeometry(outline,{
      depth:depth-2*bevel,bevelSize:bevel,bevelThickness:bevel,bevelSegments:2,
    }).translate(0,0,bevel-depth*.5);
    const m=new THREE.Mesh(geometry,material);
    m.position.set(x,y,z);m.rotation.z=angle;wheel.add(m);
  }
  for(const side of [-1,1]){
    panel(side*.084,.003,.14,.037,.023,side*.13,alloy);
    panel(side*.10,.018,.041,.030,.012,side*.11,trim,-.016);
    for(let i=0;i<3;i++)panel(side*(.085+i*.012),.019,.004,.014,.003,0,alloy,-.023);
  }
  if(style.spokes===4){
    for(const side of [-1,1])panel(side*.060,-.060,.035,.11,.022,-side*.56,alloy);
  }else if(style.spokes!==2)panel(0,-.071,.043,.109,.021,0,alloy);
  if(flat<.13)panel(0,radius-.002,.014,.025,.010,0,alloy,-.015);
  const hub=new THREE.Mesh(new THREE.CylinderGeometry(.057,.074,.034,56).rotateX(Math.PI/2).rotateZ(Math.PI/6),trim);
  hub.position.z=-.01;wheel.add(hub);
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=96;
  const c=canvas.getContext('2d');c.fillStyle='#202429';c.fillRect(0,0,256,96);
  c.fillStyle=sport?'#e5bb76':style.accent;c.font='bold 31px sans-serif';c.textAlign='center';
  c.fillText(style.badge??'APEX',128,61,228);
  const badge=new THREE.CanvasTexture(canvas);badge.colorSpace=THREE.SRGBColorSpace;
  const plate=new THREE.Mesh(new THREE.PlaneGeometry(.083,.031),new THREE.MeshBasicMaterial({map:badge}));
  plate.position.z=-.028;plate.rotation.y=Math.PI;wheel.add(plate);
  if(style.formula){
    // Machined rotary selectors flank the steering-wheel display on the single-seater.
    const dial=new THREE.CylinderGeometry(.014,.015,.009,36).rotateX(Math.PI/2);
    const knobs=new THREE.InstancedMesh(dial,alloy,4),marks=new THREE.InstancedMesh(new THREE.BoxGeometry(.002,.009,.002),trim,4);
    const transform=new THREE.Object3D();
    for(let i=0;i<4;i++){
      const side=i%2?1:-1,upper=i<2;
      transform.position.set(side*.113,upper?.037:-.034,-.031);
      transform.rotation.z=side*(upper?.45:-.72);
      transform.updateMatrix();knobs.setMatrixAt(i,transform.matrix);
      knobs.setColorAt(i,new THREE.Color(upper?0xd95238:0x4c98ce));
      transform.translateY(.005);transform.position.z-=.006;
      transform.updateMatrix();marks.setMatrixAt(i,transform.matrix);
    }
    wheel.add(knobs,marks);
  }
  if(!style.formula){
    const stitchCount=48,stitch=new THREE.MeshStandardMaterial({color:new THREE.Color(style.accent).multiplyScalar(.47),roughness:.83});
    const stitching=new THREE.InstancedMesh(new THREE.BoxGeometry(.0021,.0043,.0013),stitch,stitchCount);
    const transform=new THREE.Object3D();
    for(let i=0;i<stitchCount;i++){
      const a=i/stitchCount*Math.PI*2;
      transform.position.set(Math.cos(a)*(radius-.012),Math.max(-flat+.006,Math.sin(a)*(radius-.012)),-.012);
      transform.rotation.z=a;transform.updateMatrix();stitching.setMatrixAt(i,transform.matrix);
    }
    wheel.add(stitching);
  }
  wheel.position.copy(origin);parent.add(wheel);return wheel;
}

export function createHelm(scene,aircraft){
  const cockpit=new THREE.Group();cockpit.visible=false;scene.add(cockpit);
  const style={base:aircraft?'#25292c':'#19252a',accent:aircraft?'#93d7c4':'#8cd5f4',knots:true};
  // The two screens share the camera-relative instrument panel so pitch and roll remain readable.
  const panel=new THREE.Mesh(new THREE.BoxGeometry(2.25,.45,.18),new THREE.MeshStandardMaterial({color:style.base,roughness:.88}));
  panel.position.set(0,-.52,-1.72);cockpit.add(panel);
  const cluster=document.createElement('canvas');cluster.width=1024;cluster.height=432;
  const ctx=cluster.getContext('2d'),texture=new THREE.CanvasTexture(cluster);
  texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=8;
  const screen=new THREE.Mesh(new THREE.PlaneGeometry(.95,.40),new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
  screen.position.set(-.51,-.506,-1.615);cockpit.add(screen);
  const mediaRoot=new THREE.Group();mediaRoot.position.set(.50,-.506,-1.605);mediaRoot.scale.set(3.22,3.35,1);mediaRoot.rotation.y=Math.PI;cockpit.add(mediaRoot);
  const media=buildConsole(style,new THREE.Vector3(0,-.045,-.14),mediaRoot);
  if(aircraft){
    const frame=new THREE.MeshStandardMaterial({color:0x24292b,roughness:.78});
    for(const sign of [-1,1]){
      const pillar=new THREE.Mesh(new THREE.BoxGeometry(.085,.92,.085),frame);
      pillar.position.set(sign*1.05,.075,-1.78);pillar.rotation.z=sign*.37;cockpit.add(pillar);
    }
  }
  let next=-Infinity;
  function update(camera,state,time,audio,page,minimap){
    cockpit.visible=true;
    cockpit.position.copy(camera.position);cockpit.quaternion.copy(camera.quaternion);
    media.update(time,true,state,null,false,audio.nowPlaying,audio.hasMusic,page,minimap);
    if(time<next&&time>=next-.12)return;
    next=time+.09;
    const speed=Math.round((aircraft?state.indicated:Math.hypot(state.v,state.lateral))*3600/1852);
    const angle=(Math.round(Math.atan2(Math.sin(state.yaw),-Math.cos(state.yaw))*180/Math.PI)+360)%360;
    ctx.fillStyle='#0a171d';ctx.fillRect(0,0,1024,432);
    ctx.save();ctx.beginPath();ctx.rect(291,45,444,306);ctx.clip();
    ctx.translate(513,195);ctx.rotate(-(state.bank??state.roll??0));
    const shift=clamp((state.pitch??0)*400,-143,143);
    ctx.fillStyle=aircraft?'#29648a':'#315e7c';ctx.fillRect(-560,-560+shift,1120,560);
    ctx.fillStyle=aircraft?'#6a4736':'#123640';ctx.fillRect(-560,shift,1120,560);
    ctx.strokeStyle='#e6f1ed';ctx.lineWidth=3;
    for(let i=-3;i<=3;i++){
      const w=i===0?410:i%2===0?104:55;ctx.beginPath();ctx.moveTo(-w/2,shift+i*38);ctx.lineTo(w/2,shift+i*38);ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle='#f3ce78';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(454,197);ctx.lineTo(495,197);ctx.lineTo(513,210);ctx.lineTo(531,197);ctx.lineTo(572,197);ctx.stroke();
    function read(label,value,x,y){ctx.fillStyle=style.accent;ctx.font='bold 27px sans-serif';ctx.fillText(label,x,y);ctx.fillStyle='#eef8fa';ctx.font='bold 46px sans-serif';ctx.fillText(String(value),x,y+57);}
    read(aircraft?'KIAS':'KNOTS',speed,33,88);
    read('HEADING',String(angle).padStart(3,'0')+'°',33,250);
    read(aircraft?'ALT · FT':'ENGINE',aircraft?Math.round(state.y*3.28084):Math.round(state.throttle*100)+'%',756,88);
    read(aircraft?'VERT · FPM':'STATUS',aircraft?Math.round(state.vertical*196.85/10)*10:state.parked?'ANCHOR':'UNDER WAY',756,250);
    ctx.font='600 25px sans-serif';ctx.fillStyle='#b0cbc7';ctx.fillText(aircraft?(state.gearDown?'GEAR DOWN':'GEAR UP')+'   ·   FLAPS '+state.flapNotch:'HELM',34,407);
    const warning=aircraft?(state.crashed?'AIRFRAME DAMAGE':state.stall?'STALL':state.grounded?'ON GROUND':''):state.hit>.15?'SHALLOW WATER':'';
    ctx.fillStyle='#ff9b7f';ctx.fillText(warning,655,407);
    texture.needsUpdate=true;
  }
  return {cockpit,update,consoleSurfaces:[media.surface]};
}
