import * as T from './vendor/three.module.js';

const faces=new Map();
function artwork(key,w,h,paint){
  if(!faces.has(key)){
    const c=document.createElement('canvas');c.width=w;c.height=h;
    paint(c.getContext('2d'));faces.set(key,c);
  }
  const map=new T.CanvasTexture(faces.get(key));map.colorSpace=T.SRGBColorSpace;
  return map;
}

// The printed scale stays still. All moving parts are mounted in the binnacle.
export function analogCluster(panel,w,h,car,layout,metal){
  const ivory=layout==='heritage',sport=['pony','muscle','supra','tach'].includes(layout);
  const ink=ivory?'#282320':'#f2f0de',red=sport?'#ff4936':'#ed772e';
  const maxK=Math.ceil(car.top/40)*40,rev=Math.ceil(car.redline/1000);
  const needles=[],wheels=[];
  const black=new T.MeshStandardMaterial({color:0x121416,roughness:.73});
  const hand=new T.MeshStandardMaterial({color:red,emissive:red,emissiveIntensity:.54});
  function mount(geo,material,x,y,z,parent=panel){
    const m=new T.Mesh(geo,material);m.position.set(x,y,z);parent.add(m);return m;
  }
  mount(new T.BoxGeometry(w,h,.006),black,0,0,-.003);
  function dial(label,x,y,r,max,small=false){
    const makeFace=(label,max)=>artwork([label,max,ivory,sport].join('/'),384,384,c=>{
      c.translate(192,192);
      c.fillStyle=ivory?'#e9dfc6':sport?'#171a20':'#111415';c.fillRect(-192,-192,384,384);
      c.font='600 '+(small?50:28)+'px Arial';c.textAlign='center';c.textBaseline='middle';
      const ticks=small?10:label==='RPM'?max*5:max/4;
      for(let j=0;j<=ticks;j++){
        const a=Math.PI*(.75+1.5*j/ticks),dx=Math.cos(a),dy=Math.sin(a);
        const mark=j%5===0,inner=mark?146:160;
        c.strokeStyle=label==='RPM'&&j/ticks>.84?red:ink;c.lineWidth=mark?5:2;
        c.beginPath();c.moveTo(inner*dx,inner*dy);c.lineTo(176*dx,176*dy);c.stroke();
        if(mark&&(small?j!==5:ticks<=54||j%10===0)){
          c.fillStyle=ink;c.fillText(small?(label==='FUEL'?(j?'F':'E'):(j?'H':'C')):Math.round(j*max/ticks),dx*120,dy*120);
        }
      }
      c.fillStyle=ink;c.font='bold '+(small?36:22)+'px Arial';
      c.fillText(label==='RPM'?'×1000 rpm':label,0,small?70:66);
    });
    const map=makeFace(label,max);
    const face=new T.MeshStandardMaterial({map,emissiveMap:map,emissive:0xffffff,emissiveIntensity:.42,roughness:.78});
    mount(new T.CircleGeometry(r,64),face,x,y,.001);
    mount(new T.TorusGeometry(r,.002,8,64),metal,x,y,.002);
    const shaft=new T.Group();shaft.position.set(x,y,.004);panel.add(shaft);
    mount(new T.BoxGeometry(r*.97,Math.max(.0015,r*.046),.0018),hand,r*.338,0,0,shaft);
    mount(new T.CylinderGeometry(r*.105,r*.105,.004,20),metal,x,y,.005).rotation.x=Math.PI/2;
    needles.push({shaft,face,makeFace});
  }
  const r=Math.min(w*.191,h*.414),small=Math.min(w*.092,h*.184);
  dial('km/h',-w*.276,0,r,maxK);dial('RPM',w*.276,0,r,rev);
  dial('FUEL',0,h*.24,small,1,true);dial('TEMP',0,-h*.24,small,1,true);
  const digits=artwork('mileage',128,1600,c=>{
    c.fillStyle='#080b0e';c.fillRect(0,0,128,1600);c.fillStyle='#edeadf';
    c.font='bold 132px monospace';c.textAlign='center';c.textBaseline='middle';
    for(let n=0;n<10;n++)c.fillText(String(n),64,160*n+86);
  });
  const pitch=r*.128;
  mount(new T.BoxGeometry(6.4*pitch,pitch*1.48,.002),black,-w*.276,-r*.61,.0024);
  for(let i=0;i<6;i++){
    // A separate UV window per drum exposes one digit and the next carry.
    const map=i?digits.clone():digits;
    map.wrapT=T.RepeatWrapping;map.repeat.y=.1;map.needsUpdate=true;
    mount(new T.PlaneGeometry(pitch*.95,pitch*1.28),new T.MeshBasicMaterial({map}),-w*.276+(2.5-i)*pitch,-r*.61,.0036);
    wheels.push(map);
  }
  let miles=false;
  const maxM=Math.ceil(car.top/1.609344/20)*20;
  return (s,night,units)=>{
    if(miles!==(units==='mph')){
      miles=!miles;
      const {face,makeFace}=needles[0];
      face.map.dispose();
      face.map=face.emissiveMap=makeFace(miles?'mph':'km/h',miles?maxM:maxK);
    }
    const value=[Math.abs(s.v)*(miles?2.236936/maxM:3.6/maxK),s.rpm/(rev*1000),s.fuel??1,s.coolant??.18];
    needles.forEach(({shaft,face},i)=>{
      shaft.rotation.z=Math.PI*(1.25-1.5*T.MathUtils.clamp(value[i],0,1));
      face.emissiveIntensity=night?.93:.46;
    });
    const distance=(s.odometer??s.tripMeters??0)/(miles?1609.344:1000);
    wheels.forEach((map,i)=>{
      const n=distance/10**i,integer=Math.floor(n);
      const carry=T.MathUtils.smoothstep((n-integer)*10**i,10**i-.05,10**i);
      map.offset.y=.9-.1*(integer%10+carry);
    });
  };
}
