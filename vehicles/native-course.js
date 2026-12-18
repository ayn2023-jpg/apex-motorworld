// This adapter is evaluated in an embedded JS VM. The original driving and
// flight sources are loaded unmodified before it, with their module headers linked.
let scene = { triangles: [], walls: [], stand: [0, 0, 0], airports: [], fallback: 0 };
let vehicle = null, kind = null, lastY = undefined;

function surfaceAt(x,z,previous=undefined) {
  let best=null;
  for(const [ax,ay,az,bx,by,bz,cx,cy,cz,type] of scene.triangles){
    const ux=bx-ax,uz=bz-az,vx=cx-ax,vz=cz-az;
    const denom=ux*vz-uz*vx;
    if(Math.abs(denom)<1e-9)continue;
    const a=((x-ax)*vz-(z-az)*vx)/denom,b=(ux*(z-az)-uz*(x-ax))/denom;
    if(a<-.00001||b<-.00001||a+b>1.00001)continue;
    const uy=by-ay,vy=cy-ay,y=ay+a*uy+b*vy;
    if(previous!==undefined&&y>previous+1.8)continue;
    if(!best||y>best.y){
      best={y,type,slopeX:(uy*vz-uz*vy)/denom,slopeZ:(ux*vy-uy*vx)/denom};
    }
  }
  return best??{y:scene.fallback,type:1,slopeX:0,slopeZ:0};
}

function locate(x,z,previous=lastY,heading=0) {
  const hit=surfaceAt(x,z,previous);
  return {x,z,heading,y:hit.y,slopeX:hit.slopeX,slopeZ:hit.slopeZ,bank:0,offset:0,s:0,
    waterDepth:0,level:hit.type===7?1:0,surface:hit.type===1?'plaza':'road'};
}

function buildingContact(x,z,yaw,car,from) {
  const sin=Math.sin(yaw),cos=Math.cos(yaw);
  for(const [a,b,c,d] of scene.walls) {
    const dx=c-a,dz=d-b,n=Math.hypot(dx,dz);
    if(n<.001)continue;
    const nx=-dz/n,nz=dx/n,progress=((x-a)*dx+(z-b)*dz)/(n*n);
    if(progress<-.06||progress>1.06)continue;
    const side=(x-a)*nx+(z-b)*nz,old=(from.x-a)*nx+(from.z-b)*nz;
    const radius=Math.abs(nx*sin+nz*cos)*(car.collisionLength??4.6)*.5+
      Math.abs(nx*cos-nz*sin)*(car.collisionWidth??1.9)*.5;
    if(Math.abs(side)<radius&&Math.abs(side)<Math.abs(old)){
      const sign=Math.sign(old)||1;
      return {x:x-nx*side,z:z-nz*side,nx:nx*sign,nz:nz*sign};
    }
  }
  return null;
}

const drivingCourse = {
  openWorld:true,locate,contact:buildingContact,
  spawn:()=>({x:scene.stand[0],z:scene.stand[1],heading:scene.stand[2]}),
  data:{waterDepth:()=>0}
};
const flightWorld = {
  get meta(){return {minX:-25000,minZ:-25000,width:50000,depth:50000,spawns:[],airports:scene.airports};},
  getCell:(x,z)=>surfaceAt(x,z).type,
  getHeight:(x,z)=>surfaceAt(x,z).y,
  isCoastalLand:()=>true,
  obstacleHeight:()=>0
};
function nativeCatalog(){
  return {car:cars,plane:fleet};
}
function nativeStart(what,id,surfaces,airport,dimensions,tuning) {
  Object.assign(scene,surfaces);lastY=undefined;kind=what;
  if(kind==='plane'){
    const model=fleet.find(p=>p.id===id);
    if(!model)throw Error('Original airframe is missing');
    const selected=airport??scene.airports[0];
    if(!selected)throw Error('No runway loaded');
    vehicle=createPlaneFlight(flightWorld,selected,model,false);
  }else{
    const model=cars.find(p=>p.id===id);
    if(!model)throw Error('Original car is missing');
    const tuned=tuneCar(model,tuning??factoryTune);
    vehicle=createVehicle({...tuned,collisionWidth:dimensions[0],collisionLength:dimensions[2]},drivingCourse);
  }
  return vehicle.state;
}
function nativeStep(surfaces,input,count,wet,commands) {
  Object.assign(scene,surfaces);
  if(commands.reset)vehicle.reset();
  if(kind==='plane'){
    if(commands.flaps)vehicle.changeFlaps(commands.flaps);
    if(commands.gear)vehicle.toggleGear();
    if(commands.autoland)vehicle.toggleAutoland(scene.airports[0]?.code);
  }else{
    if(commands.park)vehicle.togglePark();
    if(commands.shift)vehicle.changeGear(commands.shift);
  }
  let before=null;
  for(let i=0;i<count;i++){
    if(i===count-1){
      const s=vehicle.state;
      before={x:s.x,y:s.y??s.road.y,z:s.z,yaw:s.yaw,pitch:s.pitch,roll:s.bank??s.roll};
    }
    lastY=vehicle.state.road?.y;
    if(kind==='plane')vehicle.update(1/120,input);
    else vehicle.update(1/120,input,wet,Boolean(commands.manual),true);
  }
  return {...vehicle.state,renderPrevious:before};
}
