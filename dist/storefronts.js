import * as THREE from './vendor/three.module.js';

const newYork=[
  ['MACY’S','HERALD SQUARE',40.75094,-73.98979,'#ede8e2','#a92038','★'],
  ['HARD ROCK','CAFE · TIMES SQUARE',40.75700,-73.98600,'#41261d','#ffc86a','●'],
  ['RADIO CITY','MUSIC HALL',40.75996,-73.97999,'#25152e','#f29270','✦'],
  ['ROCKEFELLER CENTER','30 ROCKEFELLER PLAZA',40.75862,-73.97872,'#173b45','#f0d09a','◆'],
];
const sapporo=[
  ['JR TOWER','札幌駅 · SAPPORO STATION',43.06784,141.35212,'#182c38','#c4e7ae','●'],
  ['DAIMARU','大丸札幌店',43.06790,141.34976,'#173b34','#f3dfad','◆'],
  ['SAPPORO PARCO','札幌パルコ',43.05944,141.35280,'#10372e','#e0f0e1','◇'],
  ['MITSUKOSHI','札幌三越',43.05996,141.35274,'#482820','#f0deb5','✦'],
];
const ads=[
  ['APEX MOTORCLUB','NIGHT RUNS  /  OPEN GARAGE','#242a36','#ff997a','01'],
  ['COASTLINE AUDIO','TURN UP THE DRIVE','#214043','#b9d999','FM'],
  ['NORTHLINE','MADE FOR THE ROAD','#2c263f','#edb3e0','N'],
  ['APEX GARAGE','チューニング  /  SERVICE','#233944','#8cc6e6','A'],
];

// NAD83 / New York Long Island. This is the projection used by the city assets.
function nyPoint(lat,lon){
  const rad=Math.PI/180,a=6378137,e=Math.sqrt(.0066943800229);
  const m=p=>Math.cos(p)/Math.sqrt(1-e*e*Math.sin(p)**2);
  const t=p=>Math.tan(Math.PI*.25-p*.5)/((1-e*Math.sin(p))/(1+e*Math.sin(p)))**(e*.5);
  const p1=40.6666666667*rad,p2=41.0333333333*rad,n=Math.log(m(p1)/m(p2))/Math.log(t(p1)/t(p2));
  const f=m(p1)/(n*t(p1)**n),rho=a*f*t(lat*rad)**n,r0=a*f*t(40.1666666667*rad)**n,theta=n*(lon+74)*rad;
  const foot=1200/3937;
  const x=(300000+rho*Math.sin(theta))/foot,z=(r0-rho*Math.cos(theta))/foot;
  return [(x-986000)*.3048,(208000-z)*.3048];
}

function venuePoints(data){
  const japan=data.leftHandTraffic;
  if(japan&&data.spec.id!=='sapporo')return [];
  return (japan?sapporo:newYork).map(([title,subtitle,lat,lon,background,ink,mark])=>{
    const [x,z]=japan?[(lon-141.35)*111320*Math.cos(43.066*Math.PI/180),(43.066-lat)*111132]:nyPoint(lat,lon);
    return {title,subtitle,x,z,background,ink,mark};
  });
}

function signTexture(info,board){
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=board?448:240;
  const g=canvas.getContext('2d'),h=canvas.height;
  const paint=g.createLinearGradient(0,0,1024,h);
  paint.addColorStop(0,info.background);paint.addColorStop(1,'#111822');
  g.fillStyle=paint;g.fillRect(0,0,1024,h);
  g.fillStyle=info.ink;g.fillRect(0,h-9,1024,9);
  if(board){
    g.globalAlpha=.20;
    for(let i=-220;i<1024;i+=112){g.beginPath();g.moveTo(i,h);g.lineTo(i+320,0);g.lineTo(i+369,0);g.lineTo(i+50,h);g.fill();}
    g.globalAlpha=1;
  }
  g.textAlign='center';g.textBaseline='middle';g.font=`800 ${board?128:88}px Barlow, Arial, sans-serif`;
  g.fillText(info.mark,board?141:93,h*.48,board?234:130);
  g.textAlign='left';g.fillStyle='#f9f6ef';g.font=`800 ${board?111:76}px Barlow, Arial, sans-serif`;
  const indent=board?290:183;
  g.fillText(info.title,indent,h*.42,1000-indent);
  g.font=`600 ${board?37:32}px Barlow, Arial, sans-serif`;g.fillStyle=info.ink;
  g.fillText(info.subtitle,indent,h*.70,1001-indent);
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=8;
  return map;
}

export function storefronts(data,night){
  const points=venuePoints(data),size=data.meta.tileSize;
  const origin=new THREE.Vector3(),direction=new THREE.Vector3(),ray=new THREE.Raycaster();
  function wall(mesh,x,z,height,radius){
    let best;
    for(let i=0;i<16;i++){
      const angle=i*Math.PI/8,s=Math.sin(angle),c=Math.cos(angle);
      for(const reach of [12,20,31,46,64,84]){
        const px=x+s*reach,pz=z+c*reach,type=data.getCell(px,pz);
        if(type!==1&&type!==2&&type!==3&&type!==7)continue;
        origin.set(px,data.getHeight(px,pz)+height,pz);direction.set(-s,0,-c);
        ray.set(origin,direction);ray.far=reach+radius;
        const hit=ray.intersectObject(mesh,false)[0];
        if(!hit)continue;
        const dx=hit.point.x-x,dz=hit.point.z-z;
        const score=Math.hypot(dx,dz)+reach*.09;
        if(Math.hypot(dx,dz)>radius||Math.abs(hit.face.normal.y)>.34||best&&best.score<score)continue;
        const n=hit.face.normal.clone();if(n.dot(direction)>0)n.negate();
        if(Math.abs(n.dot(direction))<.42)continue;
        best={hit,n,score};break;
      }
    }
    return best;
  }
  function mount(mesh,info,pose,board){
    const {hit,n}=pose,ground=data.getHeight(hit.point.x,hit.point.z);
    if(hit.point.y<ground+2.5)return false;
    const scale=board?7.9:5.05,w=scale,h=w*(board?.439:.235);
    const g=new THREE.Group();g.position.copy(hit.point).addScaledVector(n,.13);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),n);
    const map=signTexture(info,board),material=new THREE.MeshStandardMaterial({map,emissiveMap:map,emissive:0xffffff,
      emissiveIntensity:night?(board?.78:.64):.21,roughness:.75});
    const surface=new THREE.Mesh(new THREE.PlaneGeometry(w,h),material);
    const frame=new THREE.Mesh(new THREE.BoxGeometry(w+.11,h+.11,.13),new THREE.MeshStandardMaterial({color:0x23272e,roughness:.69,metalness:.30}));
    surface.position.z=.073;g.add(frame,surface);g.name=info.title;
    g.userData.release=()=>{map.dispose();material.dispose();frame.material.dispose();};
    mesh.add(g);return true;
  }
  return (mesh,tile)=>{
    const inTile=p=>Math.floor(p.x/size)===tile.x&&Math.floor(p.z/size)===tile.z;
    for(const venue of points.filter(inTile)){
      const hit=wall(mesh,venue.x,venue.z,4.1,venue.title==='JR TOWER'||venue.title==='DAIMARU'?52:35);
      if(hit)mount(mesh,venue,hit,false);
    }
    const near=data.meta.spawns.filter(inTile);
    if(!near.length)return;
    const seed=Math.abs(tile.x*17+tile.z*31),[title,subtitle,background,ink,mark]=ads[seed%ads.length];
    for(const place of near){
      const fx=Math.sin(place.heading),fz=Math.cos(place.heading);
      for(const side of [1,-1,2,-2]){
        const x=place.x+fz*13*side+fx*27,z=place.z-fx*13*side+fz*27;
        const pose=wall(mesh,x,z,6.4,30)??wall(mesh,x,z,4.6,30);
        if(pose&&mount(mesh,{title,subtitle,background,ink,mark},pose,true))return;
      }
    }
  };
}
