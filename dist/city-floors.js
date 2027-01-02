import {slot} from './hudson-props.js';
import * as T from './vendor/three.module.js';
import {placeModel,tabletop} from './city-models.js';
import {merchandise} from './market.js';
import {fixtures} from './concourse.js';

export function district(a,n,plan,ground=plan){
  if(a.station)return 'station';
  const kind=String(a.amenity||a.shop||a.office||'').toLowerCase();
  if(kind==='mall')return 'mall';
  if(n===1&&['restaurant','cafe','bar'].includes(kind))return 'dining';
  if((ground.category==='shop'||a.landmark)&&n<=2)return 'mall';
  if(a.levels>=4&&n===3)return 'dining';
  if(a.office||a.landmark)return 'office';
  if(['home','penthouse','hotel'].includes(plan.category))return 'home';
  if(['cafe','nightlife','dining'].includes(plan.category))return 'dining';
  return plan.category==='shop'?'mall':'office';
}

export function furnishFloor(r,a,n,box,fill){
  const {root,half:w,depth:d,step:h}=r;
  const wall=(x,z,width,depth)=>{
    const mesh=box(root,width,h,depth,x,h/2,z,'#eee4d4');
    mesh.material=r.plaster;
    r.objects.push({x,z,d:width,w:depth});
  };
  const heights={round_wooden_table_01:.79,round_wooden_table_02:.79,modern_coffee_table_01:.41,dining_table:.76,'cafe-counter':1.01,'cafe-pendant-lamp':1.17,'office-desk':.76};
  const prop=(name,x,z,width,y=0,yaw=0)=>{
    const group=placeModel(root,name,x,z,width,y,yaw);
    if(group&&heights[name])group.userData.fitHeight=heights[name];
    return group;
  };
  // Snap accessories to the loaded support surface, in room-local metres.
  function onTop(support,items){
    if(!support)return;
    const ray=new T.Raycaster();
    ray.layers.enableAll();
    const align=()=>{
      root.updateWorldMatrix(true,true);
      for(const item of items){
        if(!item)continue;
        ray.ray.origin.set(item.position.x,1.24,item.position.z).applyMatrix4(root.matrixWorld);
        ray.ray.direction.set(0,-1,0);
        const hit=ray.intersectObject(support,true).find(h=>h.distance<.95&&h.distance>.04);
        if(hit)item.position.y=1.242-hit.distance;
      }
    };
    if(support.children.length)align();
    else support.userData.align=align;
  }
  const block=(x,z,width,depth)=>r.objects.push({x,z,d:width,w:depth});
  const variant=Math.abs(Math.round(a.x*13+a.z*53)+n)%4;
  const floors= [['#747e83','#615c54','#596e70','#797278'],['#986a49','#825139','#826754','#623d33'],['#b49475','#9d7957','#b29980','#aa855f']];
  const office=r.kind==='office',dining=r.kind==='dining';
  r.jobs=[];r.objects=[];r.sockets=[];r.portables=[];r.seats=[];
  r.plan={name:office?'Office suites':dining?'Restaurant & kitchen':'Apartments'};
  r.tick=()=>{};
  // Keep the stair opening in the same lane as the walkable flight.
  for(const dir of [-1,1]){
    const y=dir<0?-.08:h-.08;
    const color=dir>0?'#eaeae7':floors[office?0:dining?1:2][variant];
    if(n+dir<1||n+dir>a.levels)box(root,w*2,.16,d,0,y,-d/2,color);
    else{
      box(root,w*2,.16,d-7.94,0,y,-(d-7.94)/2,color);
      box(root,w-4.88,.16,7.94,dir*(w+4.88)/2,y,-d+3.97,color);
      box(root,w+3.02,.16,7.94,-dir*(w-3.02)/2,y,-d+3.97,color);
    }
  }
  for(const s of [-1,1]){
    wall(s*w,-d/2,.12,d);
    wall(s*(w+1.05)/2,-d,w-1.05,.12);
    if(n+s>=1&&n+s<=a.levels){
      for(let i=0;i<24;i++)box(root,1.86,.19,.29,s*3.95,s*(i+1)*h/24-.095,-d+7.8-i*.28,'#a59987');
    }
  }
  const light=r.light;light.position.set(0,h-.5,-d*.4);light.intensity=48;light.distance=21;
  if(office){
    let desk=0;
    for(const s of [-1,1]){
      for(let z=-3.2;z>-d+9&&desk<40;z-=3.55+.26*variant){
        for(let x=3.4;x<w-1.8&&desk<40;x+=3.28+.34*(variant%2)){
          const u=x*s;
          prop('office-divider',u,z-.79,2.25);
          const table=prop('office-desk',u,z,1.64);
          prop('office-chair',u,z+1.07,.69,0,Math.PI);
          onTop(table,[prop('desk-lamp',u-.57,z-.12,.29,.76),
            prop('stapler',u+.55,z+.19,.16,.76),
            prop('office_folder',u+.55,z-.17,.31,.76),
            prop('desk-organizer',u-.56,z+.2,.18,.76)]);
          block(u,z-.23,2.26,1.29);block(u,z+1.07,.7,.7);
          const seat={kind:'seat_socket',label:'sit',x:u,z:z+1.07,angle:Math.PI,yaw:Math.PI,height:1};
          r.seats.push(seat);r.sockets.push(seat);
          if(desk<2)merchandise(r,'decor',u+.325,z+.1,.76,.16,0,true);
          else if(desk<14)tabletop(r,root,'office',r.key,u+.325,z+.1,.76,.19);
          desk++;
        }
      }
      slot(root,'office',s*6,0,-d+1,1.15,h-.38);
      prop('printer',s*7.6,-d+1,.86);
      prop('whiteboard',s*7,-d+.24,2,1.32);
      prop('water-cooler',s*2,-d+2,.58);
      prop('coat-rack',s*(w-2),-2,.7);
      prop('blinds',s*2.55,-.16,2.3,1.78,Math.PI);
    }
    fixtures(r,h,true);
  }else if(dining){
    for(const s of [-1,1]){
      const x=s*(w-3.05);
      for(let j=0;j<4;j++){
        const z=-3.7-j*2.5;
        const counter=prop('cafe-counter',x,z,2.45,0,-s*Math.PI/2);
        const appliances=[prop(['coffee-machine','deep-fryer','environment_bottles','cash-register-cafe'][j],x,z,.53,1.01)];
        prop('bar-stool',x-s*1.15,z,.54);
        if(!j){
          const prop=merchandise(r,'food',x,z+.69,1.02,.26);
          r.jobs.push({x:x+s*.87,z:z+.58,yaw:-s*Math.PI/2,role:'barista',prop});
        }else if(j===1)merchandise(r,'food',x,z+.69,1.02,.26,0,true);
        else tabletop(r,root,'dining',r.key,x,z+.69,1.02);
        if(!j)appliances.push(prop('metal_tray',x,z-.72,.48,1.02));
        onTop(counter,appliances);
        block(x,z,1.14,2.45);
      }
      prop('menu-board',x,-2.24,.85,.83,-s*Math.PI/2);
      for(let z=-4;z>-d+9;z-=3.52+.16*variant){
        const u=s*3.1;
        const table=prop(variant%2?'round_wooden_table_02':'round_wooden_table_01',u,z,1.08),settings=[];block(u,z,1.12,1.12);
        for(const dir of [-1,1]){
          if(z===-4||variant===2){
            prop('Sofa_01',u,z+dir*1.08,1.66,0,dir>0?Math.PI:0);
            block(u,z+dir*1.08,1.66,.9);
          }else prop('environment_stool',u,z+dir*.97,.57);
          settings.push(prop('environment_plate',u,z+dir*.29,.29,.79));
          settings.push(prop('cutlery-set',u+.265,z+dir*.27,.17,.8));
        }
        // Keep the round rim clear of overhanging dishes.
        settings.push(prop('condiment-bottles',u-.31,z,.2,.8),prop('napkin-dispenser',u+.31,z,.21,.8));
        onTop(table,settings);
        prop('cafe-pendant-lamp',u,z,.62,h-1.18);
      }
      slot(root,'greens',s*2,0,-d+2,.84,1.36);
    }
  }else{
    const suites=[];
    for(const side of [-1,1]){
      for(let j=0;j<Math.min(3,Math.floor((d-8)/9));j++){
        const x=side*(w-4.2),z=-.55-j*9;
        const content=new T.Group();
        content.position.set(x,0,z);root.add(content);
        const suite={apartment:true,ceiling:h,content,light:new T.PointLight(0xffebc7,5,7)};
        suite.light.position.set(0,2.8,-3);content.add(suite.light);
        fill(suite,10+(j*3+n+(side+1))%10,r.key+'/'+side+'/'+j);
        suites.push(suite);
        for(const b of content.userData.footprints??[]){
          (root.userData.footprints??=[]).push({...b,x:b.x+x,z:b.z+z});
        }
        const coffee=prop('modern_coffee_table_01',x,z-3.25,1.04,0,Math.PI/2);
        block(x,z-3.25,1.04,.52);
        const book=tabletop(r,root,'home',r.key,x,z-3.28,.41,.17);
        onTop(coffee,[book?.node]);
        prop('dining_table',x+side*2.67,z-1.45,1.32);
        block(x+side*2.67,z-1.45,1.32,.82);
        for(const list of ['objects','sockets','portables'])for(const o of suite[list])r[list].push({...o,x:o.x+x,z:o.z+z});
        wall(x,z-8.5,7.8,.12);
        // Shared wet wall and a screen with a walkable opening to the washroom.
        wall(x-.23,z-6.95,.1,3);
        wall(x-.81,z-5.46,1.25,.10);
        wall(x+side*3.35,z-4.26,.12,8.4);
        wall(x-side*3.45,z-5.46,.1,5.98);
        if(!j)prop('curtains',x,z+.36,2.1,.27,Math.PI);
        onTop(prop('nightstand',x+side*2.67,z-6.9,.63),[prop('desk-lamp',x+side*2.67,z-6.9,.34,.62)]);
      }
    }
    r.tick=dt=>suites.forEach(s=>s.tick(dt));
  }
  for(const side of [-1,1])for(let z=-2;z>-d+3;z-=6)slot(root,'greens',side*(w-1.06),0,z,.78,1.26);
}

export function mallProps(r){
  const {root,half:w,depth:d,layout}=r;
  r.jobs=[];
  for(const {x,z,s,u,line,k} of r.shops){
    if(z>-19){
      placeModel(root,'cash_register',u+s*.33,line,.42,.94,-s*Math.PI/2);
      const prop=merchandise(r,k===2?'food':'ceramics',u-s*.39,line,.94,.24,0,true);
      r.jobs.push({x:u,z:line+.8,yaw:Math.PI,role:'cashier',prop});
    }else slot(root,'retail',u,.94,line,.42,.56);
  }
  for(const s of [-1,1]){
    if(d>31&&w>=15){
      const u=s*(w-6.78);
      placeModel(root,'round_wooden_table_01',u,-d+3,1.03);
      for(const end of [-1,1])placeModel(root,'bar-stool',u+end*.89,-d+3,.48);
      r.objects.push({x:u,z:-d+3,d:2.36,w:1.1});
    }
    slot(root,'greens',s*(w-5.1),0,-1.33,.87,1.35);
  }
  if(r.floor===1&&d>27){
    const at=-d*.56;
    if(layout.theme===2){
      placeModel(root,'fountain',0,at,3.35);
      r.objects.push({x:0,z:at,d:3.35,w:3.35});
    }else for(const side of [-1,1]){
      const x=side*2.12;
      if(layout.theme===1){
        slot(root,'shelf',x,0,at,1.26,1.9,side*Math.PI*.5);
        r.objects.push({x,z:at,d:1.3,w:1.3});
      }else{
        slot(root,'bench',x,0,at,1.92,1.08,side*Math.PI/2);
        r.objects.push({x,z:at,d:.82,w:1.92});
      }
    }
  }
}
