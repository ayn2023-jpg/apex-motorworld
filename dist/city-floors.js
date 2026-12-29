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
  const prop=(name,x,z,width,y=0,yaw=0)=>placeModel(root,name,x,z,width,y,yaw);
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
      for(let i=0;i<24;i++)box(root,1.86,.19,.29,s*3.95,s*(i+.5)*h/24,-d+7.8-i*.28,'#a59987');
    }
  }
  const light=r.light;light.position.set(0,h-.5,-d*.4);light.intensity=48;light.distance=21;
  if(office){
    let desk=0;
    for(const s of [-1,1]){
      for(let z=-3.2;z>-d+9&&desk<40;z-=3.55+.26*variant){
        for(let x=3.4;x<w-1.8&&desk<40;x+=3.28+.34*(variant%2)){
          const u=x*s;
          prop('office-divider',u,z-.67,2.25);
          prop('office-desk',u,z,1.64);
          prop('office-chair',u,z+1.07,.69,0,Math.PI);
          prop('desk-lamp',u-.59,z-.08,.29,.76);
          prop('stapler',u+.54,z+.22,.16,.76);
          prop('office_folder',u+.55,z-.2,.31,.76);
          prop('desk-organizer',u-.56,z+.23,.18,.76);
          block(u,z-.23,2.26,1.29);block(u,z+1.07,.7,.7);
          const seat={kind:'seat_socket',label:'sit',x:u,z:z+1.07,angle:Math.PI,yaw:Math.PI,height:1};
          r.seats.push(seat);r.sockets.push(seat);
          if(desk<2)merchandise(r,'decor',u+.325,z+.1,.76,.16,0,true);
          else if(desk<14)tabletop(r,root,'office',r.key,u+.325,z+.1,.76,.19);
          desk++;
        }
      }
      prop('filing-cabinet',s*6,-d+1,.85);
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
        prop('cafe-counter',x,z,2.5,0,-s*Math.PI/2);
        prop(['coffee-machine','deep-fryer','environment_bottles','cash-register-cafe'][j],x,z,.53,1.01);
        prop('bar-stool',x-s*1.15,z,.54);
        if(!j){
          const prop=merchandise(r,'food',x,z+.69,1.02,.26);
          r.jobs.push({x:x+s*.87,z:z+.58,yaw:-s*Math.PI/2,role:'barista',prop});
        }else if(j===1)merchandise(r,'food',x,z+.69,1.02,.26,0,true);
        else tabletop(r,root,'dining',r.key,x,z+.69,1.02);
        if(!j)prop('metal_tray',x,z-.72,.48,1.02);
        block(x,z,1.14,2.45);
      }
      prop('menu-board',x,-1.35,.85);
      for(let z=-4;z>-d+9;z-=3.52+.16*variant){
        const u=s*3.1;
        prop('cafe-table',u,z,1.08);block(u,z,1.12,1.12);
        for(const dir of [-1,1]){
          if(z===-4||variant===2){
            prop('sofa_double',u,z+dir*.99,1.72,0,dir>0?Math.PI:0);
            block(u,z+dir*.99,1.72,.7);
          }else prop('environment_stool',u,z+dir*.91,.51);
          prop('environment_plate',u,z+dir*.29,.29,.79);
          prop('cutlery-set',u+.22,z+dir*.27,.17,.8);
        }
        prop('menu',u-.35,z+.26,.18,.8);
        prop('condiment-bottles',u-.31,z,.2,.8);
        prop('napkin-dispenser',u+.31,z,.21,.8);
        prop('cafe-pendant-lamp',u,z,.62,h-1.18);
      }
      prop('decoration_plant1',s*2,-d+2,.84);
    }
  }else{
    const suites=[];
    for(const side of [-1,1]){
      for(let j=0;j<Math.min(3,Math.floor((d-8)/9));j++){
        const x=side*(w-4.2),z=-.55-j*9;
        const content=new T.Group();
        content.position.set(x,0,z);root.add(content);
        const suite={apartment:true,content,light:new T.PointLight(0xffebc7,5,7)};
        suite.light.position.set(0,2.8,-3);content.add(suite.light);
        fill(suite,10+(j*3+n+(side+1))%10,r.key+'/'+side+'/'+j);
        suites.push(suite);
        prop('coffee_table',x,z-3.25,.84);
        block(x,z-3.25,.84,.62);
        tabletop(r,root,'home',r.key,x+side*2.35,z-6.68,.62,.17);
        prop('dining-table',x-side*2.47,z-1.25,1.13);
        block(x-side*2.47,z-1.25,1.13,.84);
        for(const list of ['objects','sockets','portables'])for(const o of suite[list])r[list].push({...o,x:o.x+x,z:o.z+z});
        wall(x,z-8.5,7.8,.12);
        wall(x-side*3.45,z-5.46,.1,5.98);
        prop('curtains',x,z-.06,2.1,.27,Math.PI);
        prop('nightstand',x+side*2.35,z-6.9,.63);
        prop('desk-lamp',x+side*2.35,z-6.9,.34,.62);
      }
    }
    r.tick=dt=>suites.forEach(s=>s.tick(dt));
  }
  for(const side of [-1,1])for(let z=-2;z>-d+3;z-=6)prop('potted_plant',side*(w-1.06),z,.78);
}

export function mallProps(r){
  const {root,half:w,depth:d,layout}=r;
  r.jobs=[];
  for(const s of [-1,1]){
    const x=s*(w-4);
    for(let z=-5,j=0;z>-d+4;z-=6.4,j++){
      const name=['cash_register','clothes-rack','stylized-mannequin','vending-machine','atm'][j?1+(j+layout.theme)%4:0];
      if(!j){
        placeModel(root,name,x,-3.65,.45,.98,-s*Math.PI/2);
        const prop=merchandise(r,layout.theme%2?'food':'ceramics',x+.19*s,-4.24,.98,.22);
        r.jobs.push({x:x+s*.98,z:-4.22,yaw:-s*Math.PI/2,role:'cashier',prop});

      }else if(j<4){
        merchandise(r,j===1?layout.goods:s<0?'seating':'market',x,z,0,1.1,-s*Math.PI/2);
        r.objects.push({x,z,w:1.12,d:1.12});
      }else placeModel(root,name,x,z,1.04,0,-s*Math.PI/2);
    }
    const display=s*(w-3.55-layout.shift),line=-1.84;
    placeModel(root,'office-desk',display,line,1.64);
    r.objects.push({x:display,z:line,d:1.64,w:.82});
    const cleaner=s<0&&(layout.theme===2||layout.theme===4||r.floor>1);
    if(cleaner){
      const prop=merchandise(r,'tools',display,line,.76,.28,0,false,'','all_purpose_cleaner');
      r.jobs.push({x:display,z:line-.98,yaw:0,role:'cleaner',prop});
    }
    for(const offset of (cleaner?[-.54,.54]:[-.54,0,.54]))merchandise(r,['tools','decor','ceramics','food','decor'][layout.theme],display+offset,line,.76,.32,0,true);
    placeModel(root,'trashcan',s*(w-1.6),-1.6,.51);
    if(d>30){
      const u=s*(w-3.2);
      placeModel(root,'cafe-table',u,-d+5.5,1.03);
      for(const end of [-1,1])placeModel(root,'bar-stool',u+end*.89,-d+5.5,.48);
      r.objects.push({x:u,z:-d+5.5,d:2.36,w:1.1});
    }
    placeModel(root,'wet-floor-sign',s*2.7,-2.2,.41);
    placeModel(root,'street-planter',s*(w-4),-d+2,1.07);
  }
  if(r.floor===1&&layout.theme!==2){
    const z=-d*.54;
    const arcade=layout.theme===1,stalls=layout.theme===3;
    for(const s of [-1,1]){
      const x=s*(arcade?1.84:stalls?1.5:.95);
      const at=z+(arcade?s*1.8:stalls?-1.9:0);
      const kind=['furniture','games','decor','market','seating'][layout.theme];
      merchandise(r,kind,x,at,0,1.38,s*Math.PI*.5);
      r.objects.push({x,z:at,d:1.42,w:1.42});
      if((arcade||stalls)&&d>29){
        merchandise(r,kind,x,at+3.8,0,1.38,s*Math.PI*.5);
        r.objects.push({x,z:at+3.8,d:1.42,w:1.42});
      }
    }
  }else if(r.floor===1&&d>27){
    placeModel(root,'fountain',0,-d*.55,3.35);
    r.objects.push({x:0,z:-d*.55,d:3.35,w:3.35});
  }
}
