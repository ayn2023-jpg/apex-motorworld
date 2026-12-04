import * as THREE from './vendor/three.module.js';
import { clamp, random } from './data.js';

export function glassWeather(base,top,glassWidth,filmOpacity=.96) {
  const width=384,height=192;
  const film=document.createElement('canvas'),output=document.createElement('canvas');
  film.width=output.width=width;film.height=output.height=height;
  const filmCtx=film.getContext('2d'),ctx=output.getContext('2d');
  const map=new THREE.CanvasTexture(output);
  map.colorSpace=THREE.SRGBColorSpace;
  const out=new THREE.Vector3();
  const ch=base.distanceTo(top);
  const up=top.clone().sub(base).normalize();
  const across=new THREE.Vector3(1,0,0);
  out.crossVectors(across,up).normalize();
  const group=new THREE.Group();
  group.position.copy(base);
  // The pane and swept blade segments share the same windshield coordinates.
  const geom=new THREE.BufferGeometry();
  const pos=[],uv=[0,0,1,0,.89,1,.11,1];
  for(const [x,y] of [[-.5,0],[.5,0],[.39,1],[-.39,1]]){
    const p=across.clone().multiplyScalar(x*glassWidth).addScaledVector(up,y*ch).addScaledVector(out,-.014);
    pos.push(...p);
  }
  geom.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geom.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geom.setIndex([0,1,2,0,2,3]);
  const mat=new THREE.MeshBasicMaterial({map,transparent:true,side:THREE.DoubleSide,depthWrite:false,opacity:filmOpacity,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-2});
  const pane=new THREE.Mesh(geom,mat);
  pane.renderOrder=12;pane.visible=false;group.add(pane);
  const armMat=new THREE.MeshStandardMaterial({color:0x14171a,roughness:.56,metalness:.38});
  const rubber=new THREE.MeshStandardMaterial({color:0x090a0b,roughness:.91});
  const shaft=new THREE.BoxGeometry(.014,1,.016);
  const bladeGeo=new THREE.BoxGeometry(.011,1,.020);
  const hingeGeo=new THREE.CylinderGeometry(.024,.029,.026,12);
  const blades=[];
  for(let i=0;i<2;i++){
    const x=(i===0?-.27:.30)*glassWidth;
    const baseAngle=i===0?.065:3.075;
    const r=Math.min(glassWidth*.63,ch*1.20)*(i===0?1:.96);
    const arm=new THREE.Mesh(shaft,armMat),blade=new THREE.Mesh(bladeGeo,rubber),cap=new THREE.Mesh(hingeGeo,armMat);
    const hub=across.clone().multiplyScalar(x).addScaledVector(up,ch*.042).addScaledVector(out,.008);
    cap.position.copy(hub);
    cap.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),out);
    group.add(arm,blade,cap);
    blades.push({x,arm,blade,cap,hub,r,reach:r,sweep:i===0?2.01:-2.09,baseAngle,angle:baseAngle,oldAngle:baseAngle});
  }
  const yAxis=new THREE.Vector3(0,1,0),direction=new THREE.Vector3();
  const drops=[],rnd=random(53109);
  const sy=(height-1)/ch,sx=(width-1)/glassWidth;
  let phase=0,spawner=0,elapsed=0,filmAmount=0,dirty=false;
  function reachAt(arm,angle){
    const dx=Math.cos(angle),dy=Math.sin(angle),margin=.024;
    let reach=arm.r;
    if(dy>.001)reach=Math.min(reach,(ch*.958-ch*.042)/dy);
    const taper=.22*glassWidth*.5/ch;
    for(const side of [-1,1]){
      const facing=side*dx+taper*dy;
      if(facing>.001)reach=Math.min(reach,(glassWidth*.5-margin-taper*ch*.042-side*arm.x)/facing);
    }
    return Math.max(.06,reach);
  }
  function articulate(arm) {
    direction.copy(across).multiplyScalar(Math.cos(arm.angle)).addScaledVector(up,Math.sin(arm.angle));
    arm.reach=reachAt(arm,arm.angle);
    arm.arm.position.copy(arm.hub).addScaledVector(direction,arm.reach*.306);
    arm.arm.scale.y=arm.reach*.62;
    arm.arm.quaternion.setFromUnitVectors(yAxis,direction);
    arm.blade.position.copy(arm.hub).addScaledVector(direction,arm.reach*.67).addScaledVector(out,.005);
    arm.blade.scale.y=arm.reach*.65;
    arm.blade.quaternion.copy(arm.arm.quaternion);
  }
  for(const arm of blades)articulate(arm);
  function clearSector(arm) {
    const pivotX=width*.5+arm.x*sx,pivotY=height*.958,low=Math.min(arm.oldAngle,arm.angle)-.047,high=Math.max(arm.oldAngle,arm.angle)+.047;
    const span=reachAt(arm,(low+high)*.5);
    filmCtx.save();
    filmCtx.translate(pivotX,pivotY);filmCtx.scale(sx,-sy);
    filmCtx.globalCompositeOperation='destination-out';filmCtx.globalAlpha=.985;
    filmCtx.beginPath();
    filmCtx.arc(0,0,span*1.018,low,high);
    filmCtx.arc(0,0,span*.33,high,low,true);
    filmCtx.closePath();filmCtx.fill();filmCtx.restore();
    for(const drop of drops) {
      const dx=(drop.x-pivotX)/sx,dy=(pivotY-drop.y)/sy;
      const radius=Math.hypot(dx,dy),angle=Math.atan2(dy,dx);
      if(radius>span*.33&&radius<reachAt(arm,angle)*1.025&&angle>low&&angle<high)drop.life=0;
    }
  }
  function update(dt,rain,mode,speed,visible) {
    const enabled=mode>0;
    const next=phase+dt*(mode===2?1.27:.84);
    phase=enabled?next%1:phase>0&&next<1?next:0;
    const swing=.5-.5*Math.cos(phase*Math.PI*2);
    for(const arm of blades){
      arm.angle=arm.baseAngle+swing*arm.sweep;
      articulate(arm);
    }
    pane.visible=visible&&(filmAmount>.006||drops.length>0||rain>.012);
    if(dt<=0)return;
    elapsed+=dt;
    if(elapsed<.031)return;
    const step=elapsed;elapsed=0;
    filmAmount=clamp(filmAmount+step*(rain*.11-(1-rain)*.035),0,1);
    filmCtx.globalCompositeOperation='source-over';
    filmCtx.globalAlpha=rain>.015?clamp(step*rain*.095,0,.13):0;
    filmCtx.fillStyle='#939faa';filmCtx.fillRect(0,0,width,height);
    filmCtx.globalCompositeOperation='destination-out';
    filmCtx.globalAlpha=clamp(step*(.12*(1-rain)+speed*.0009),0,.09);
    filmCtx.fillRect(0,0,width,height);
    filmCtx.globalCompositeOperation='source-over';filmCtx.globalAlpha=1;
    spawner+=step*rain*(28+speed*.57);
    while(spawner>=1){
      spawner--;
      if(drops.length>=154)drops.shift();
      drops.push({x:rnd()*width,y:rnd()*height,r:1.0+rnd()**3*6.6,life:3+rnd()*16,
        speed:.2+rnd()*2.8,skew:rnd()-.5});
    }
    for(const arm of blades){
      if(Math.abs(arm.angle-arm.oldAngle)>.011)clearSector(arm);
      arm.oldAngle=arm.angle;
    }
    let count=0;
    for(const drop of drops){
      drop.life-=step*(.57+(1-rain)*.9);
      drop.y+=step*(drop.speed+drop.r*.58+speed*.031);
      drop.x+=step*(drop.skew*.9+drop.skew*speed*.091);
      if(drop.life>0&&drop.y<height+8)drops[count++]=drop;
    }
    drops.length=count;
    if(!pane.visible&&!dirty)return;
    dirty=pane.visible;
    ctx.clearRect(0,0,width,height);ctx.drawImage(film,0,0);
    for(const drop of drops){
      const {x,y,r}=drop;
      const tail=r*(1.6+drop.speed*.53);
      ctx.strokeStyle='rgba(201,218,228,.26)';ctx.lineWidth=Math.max(.57,r*.37);ctx.beginPath();
      ctx.moveTo(x+drop.skew*tail,y-tail);ctx.quadraticCurveTo(x+.7,y-r*.6,x,y);ctx.stroke();
      let gloss=ctx.createRadialGradient(x-r*.29,y-r*.35,.3,x,y,r*1.14);
      gloss.addColorStop(0,'rgba(211,225,238,.87)');gloss.addColorStop(.39,'rgba(114,134,155,.46)');
      gloss.addColorStop(.72,'rgba(12,20,36,.51)');gloss.addColorStop(.90,'rgba(191,209,229,.84)');
      gloss.addColorStop(1,'rgba(150,162,180,0)');ctx.fillStyle=gloss;
      ctx.beginPath();ctx.ellipse(x,y,r,r*(1+drop.speed*.12),drop.skew,0,Math.PI*2);ctx.fill();
    }
    map.needsUpdate=true;
  }
  return {group,update};
}

