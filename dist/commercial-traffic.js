import * as THREE from './vendor/three.module.js';

export function commercialTraffic({separateWheels=false}={}){
  const color=new THREE.Color();
  const dark=0x20282e,black=0x242629,glass=0x304752,metal=0x98a5a8,amber=0xd98529;
  function model(kind,width,height,length,mass){
    const positions=[],normals=[],colors=[],indices=[];
    const matrix=new THREE.Matrix4(),normalMatrix=new THREE.Matrix3(),p=new THREE.Vector3();
    function add(geometry,tint,x,y,z){
      color.setHex(tint);matrix.makeTranslation(x,y,z);normalMatrix.getNormalMatrix(matrix);
      const pos=geometry.attributes.position,n=geometry.attributes.normal,start=positions.length/3;
      for(let i=0;i<pos.count;i++){
        p.fromBufferAttribute(pos,i).applyMatrix4(matrix);positions.push(p.x,p.y,p.z);
        p.fromBufferAttribute(n,i).applyMatrix3(normalMatrix).normalize();normals.push(p.x*127,p.y*127,p.z*127);
        colors.push(color.r*255,color.g*255,color.b*255);
      }
      for(let i=0;i<(geometry.index?.count??pos.count);i++)indices.push(start+(geometry.index?.getX(i)??i));
      geometry.dispose();
    }
    function box(w,h,l,x,y,z,tint){add(new THREE.BoxGeometry(w,h,l),tint,x,y,z);}
    function profile(points,w,z,tint,bevel=.065){
      const shape=new THREE.Shape();points.forEach(([a,b],i)=>i?shape.lineTo(-a,b):shape.moveTo(-a,b));shape.closePath();
      add(new THREE.ExtrudeGeometry(shape,{depth:w,bevelEnabled:true,bevelSize:bevel,bevelThickness:bevel,bevelSegments:2,steps:1,curveSegments:1}).rotateY(Math.PI/2),tint,-w/2,0,z);
    }
    const bus=kind==='bus',semi=kind==='semi',w=width,half=length/2;
    const lamps={headY:bus?1.04:1.13,tailY:bus?2.02:1.14,turnY:bus?1.84:1.11};
    const body=bus?0xe4e8e2:semi?0xddded5:0xe5e8db,cab=bus?body:semi?0x39657b:0xa9bbc5;
    const back=bus?-half:semi?-half: -half;
    const cabEnd=bus?half:semi?half-3.2:half-1.76;
    const radius=semi?.49:bus?.48:.43;
    const axles=semi?[half-1.05,half-4.45,-half+1.55,-half+2.58]:bus?[half-2.12,-half+2.11]:[half-1.15,-half+1.35];
    box(w*.73,.23,length-.31,0,.62,0,black);
    if(!separateWheels)for(const z of axles)for(const s of [-1,1]){
      add(new THREE.CylinderGeometry(radius,radius,.29,18).rotateZ(Math.PI/2),black,s*(w*.5-.08),radius,z);
      add(new THREE.CylinderGeometry(radius*.53,radius*.53,.035,12).rotateZ(Math.PI/2),metal,s*(w*.5+.07),radius,z);
      add(new THREE.CylinderGeometry(radius*.23,radius*.23,.053,12).rotateZ(Math.PI/2),dark,s*(w*.5+.09),radius,z);
    }
    if(bus){
      profile([[back+.10,.87],[back+.07,2.97],[back+.52,3.22],[half-.57,3.22],[half-.18,2.95],[half-.10,.88]],w*.94,0,body);
      const count=7;
      for(const s of [-1,1]){
        box(.043,.28,length-.33,s*(w*.48+.046),1.45,0,0x16647c);
        for(let i=0;i<count;i++)box(.055,.72,1.20,s*(w*.48+.035),2.36,half-1.2-i*1.5,glass);
        for(let i=0;i<count;i++)box(.019,.046,1.06,s*(w*.48+.068),2.57,half-1.2-i*1.5,0x526771);
        for(const z of axles){
          add(new THREE.TorusGeometry(radius*1.13,.037,6,18,Math.PI).rotateY(Math.PI/2),dark,s*w*.484,radius,z);
        }
        for(let i=0;i<10;i++)box(.027,.034,.78,s*(w*.48+.032),1.02+i*.055,-half+.91,dark);
        box(.060,1.58,.88,s*(w*.48+.04),1.65,half-.89,dark);
        box(.068,1.10,.34,s*(w*.48+.04),1.95,half-1.11,glass);
      }
      box(w*.83,1.04,.075,0,2.34,half-.11,glass);
      box(w*.62,.27,.08,0,2.98,half-.15,0x141b1b);
      box(w*.83,.21,.10,0,.98,half-.058,black);
      box(w*.82,.061,.065,0,1.126,half-.027,0x16647c);
      for(let i=0;i<20;i++)box(.039,.043,.014,(i-9.5)*.068,2.98,half-.105,amber);
      box(w*.62,.18,2.1,0,3.33,-2.8,dark);
      box(w*.41,.045,.85,0,3.24,2.6,metal);
      for(let i=0;i<9;i++)box(w*.45,.015,.049,0,3.428,-3.58+i*.18,metal);
      box(w*.79,.57,.087,0,2.45,-half+.016,dark);
      box(w*.73,.49,.094,0,2.45,-half+.004,glass);
      box(w*.53,.18,.077,0,2.03,-half+.035,black);
      box(w*.93,.29,.084,0,1.43,-half+.013,0x16647c);
      box(w*.97,.20,.116,0,.91,-half+.027,dark);
      box(w*.64,.42,.026,0,1.18,-half+.021,0xadb7b8);
      for(let i=0;i<8;i++)box(w*.53,.013,.035,0,1.008+i*.043,-half+.004,dark);
      box(.31,.11,.053,0,1.64,-half+.026,0xc8cec8);
      for(const side of [-1,1]){
        box(.15,.58,.10,side*w*.396,1.89,-half+.019,black);
        box(.103,.17,.025,side*w*.396,2.02,-half-.041,0xac2615);
        box(.103,.11,.025,side*w*.396,1.84,-half-.041,amber);
        box(.103,.080,.025,side*w*.396,1.70,-half-.041,0xcdd9d9);
      }
    }else{
      const cargoFront=cabEnd-(semi?.39:.14),floor=semi?1.28:1.04,roof=height-.085;
      profile([[back+.13,floor],[back+.13,roof],[cargoFront,roof],[cargoFront,floor]],w*.94,0,body,.042);
      for(const s of [-1,1]){
        const center=(cargoFront+back)*.5;
        box(.032,.085,cargoFront-back,s*w*.485,floor+.075,center,metal);
        if(semi)for(let z=back+.6;z<cargoFront-.1;z+=.38)box(.018,roof-floor-.18,.018,s*w*.49,(roof+floor)*.5,z,0xb8bec0);
      }
      const cabRoof=semi?3.25:2.64;
      profile([[cabEnd,.84],[cabEnd,cabRoof-.12],[cabEnd+.37,cabRoof],[half-1.19,cabRoof],
        [half-.78,1.96],[half-.13,1.72],[half-.09,.86]],w*.85,0,cab);
      profile([[half-1.24,cabRoof-.17],[half-1.07,cabRoof-.27],[half-.78,1.96],[half-.91,1.94]],w*.75,0,glass,.013);
      for(const s of [-1,1]){
        box(.029,.53,.54,s*w*.455,cabRoof-.49,half-1.31,glass);
        box(.052,.025,.26,s*w*.456,cabRoof-.87,half-1.70,metal);
        box(.26,.14,.16,s*w*.52,1.91,half-.72,dark);
        box(.11,.15,.076,s*w*.59,1.93,half-.68,metal);
        box(.065,.14,.66,s*w*.46,.71,half-1.72,metal);
        for(const z of axles)add(new THREE.TorusGeometry(radius*1.15,.041,6,18,Math.PI).rotateY(Math.PI/2),dark,s*w*.47,radius,z);
      }
      if(semi){
        const drum=new THREE.CylinderGeometry(.285,.285,1.45,18).rotateX(Math.PI/2);
        for(const s of [-1,1]){
          add(drum.clone(),metal,s*w*.30,.73,half-3.41);
          for(const z of [half-3.93,half-2.89])add(new THREE.CylinderGeometry(.299,.299,.072,16).rotateX(Math.PI/2),dark,s*w*.30,.73,z);
          box(.10,.115,1.16,s*w*.45,1.00,half-2.39,metal);
        }
        drum.dispose();
        const skid=new THREE.CylinderGeometry(.22,.27,.81,12);
        add(skid,metal,0,.92,half-4.48);
      }
      box(w*.45,.43,.07,0,1.36,half-.030,black);
      for(let i=0;i<6;i++)box(w*.41,.018,.017,0,1.20+i*.063,half+.012,metal);
      box(w*.87,.18,.124,0,.87,half-.053,metal);
      box(w*.46,.22,.08,0,1.87,-half+.028,metal);
      box(.035,roof-floor-.16,.084,0,(roof+floor)*.5,-half+.019,dark);
      for(const side of [-1,1]){
        box(.035,roof-floor-.23,.043,side*w*.328,(roof+floor)*.5,-half+.043,metal);
        for(const y of [floor+.19,roof-.21])box(.17,.065,.052,side*w*.323,y,-half+.017,dark);
        box(.64,.09,.10,side*w*.26,floor-.16,-half+.07,0xae2118);
      }
      box(w*.90,.16,.128,0,floor-.27,-half+.084,metal);
    }
    for(const s of [-1,1]){
      box(.27,.14,.07,s*w*.37,lamps.headY,half-.055,0xe8e9d6);
      if(!bus)box(.18,.15,.081,s*w*.39,lamps.tailY,-half+.059,0x9e2318);
      for(let z=-half+.50;z<half-.5;z+=1.6)box(.047,.069,.125,s*w*.484,.94,z,amber);
    }
    return {kind,mass,axles,radius,lamps,size:[w,height,length],position:new Float32Array(positions),normal:new Int8Array(normals),color:new Uint8Array(colors),index:new Uint16Array(indices)};
  }
  return [model('truck',2.39,3.20,6.50,5900),model('bus',2.54,3.45,11.72,12600),model('semi',2.56,4.08,15.40,24100)];
}
