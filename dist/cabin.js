import * as THREE from './vendor/three.module.js';
export {buildConsole} from './cabin-console.js?v=32';

// Trim, gauge architecture, display proportions and wheel geometry are specified per vehicle.
const interiors={
  'apex-van':['#303436','#4e575a','#e6ac57','utility','compact',.188,.184,4],
  'bentley-mulliner':['#241f1b','#c88f62','#dec292','classic','wide',.173,.171,3],
  'lotus-77':['#14140f','#58442c','#d5ab52','single','compact',.133,.133,3],
  'mercedes-eqs':['#171c29','#c9c7bc','#7daff7','panoramic','wide',.172,.151,2],
  'mercedes-amg-gt':['#19191c','#622927','#e66d50','sport','compact',.166,.135,3],
  mustang:['#212227','#462829','#60bff9','classic','wide',.179,.171,3],
  'nissan-titan':['#252629','#725441','#f09751','utility','stack',.192,.183,4],
  'tesla-model-x':['#23272a','#dedcd5','#8bc8f2','digital','portrait',.179,.164,3],
  'toyota-supra':['#201f20','#7c2722','#ff584f','single','wide',.158,.153,3],
  c44:['#14171a','#262a2f','#c8ef69','sport','compact',.143,.083,2],
  vesper:['#17191e','#aa501e','#ffb15c','sport','stack',.154,.122,3],
  kestrel:['#232932','#582e35','#ff9289','touring','wide',.159,.143,3],
  solstice:['#302520','#a57951','#e9bd89','classic','wide',.166,.164,3],
  apex:['#171c20','#362d27','#e6d04c','sport','compact',.151,.108,2],
  'flat-six':['#24231f','#985d40','#bddb86','single','wide',.161,.159,3],
  muscle:['#242324','#432726','#ff705e','classic','compact',.173,.171,3],
  hatch:['#2a2c30','#494e52','#7cc9f1','single','compact',.151,.143,3],
  executive:['#28252b','#d4b69f','#ca86ec','panoramic','portrait',.163,.157,3],
  range:['#252a23','#6b654b','#c6df9d','touring','stack',.173,.172,4],
  summit:['#242927','#c7c9b6','#80e1c2','panoramic','wide',.174,.161,4],
  limousine:['#302925','#e4d1ae','#efc37e','classic','portrait',.177,.176,2],
  electric:['#222a32','#aebcca','#8adfee','digital','wide',.155,.119,2],
  retro:['#3d3d38','#857653','#f1cf88','single','compact',.157,.156,2],
  'delivery-truck':['#2e3337','#4b5358','#e4b588','touring','compact',.172,.171,4],
  'city-bus':['#252f35','#385666','#8ce2f1','digital','stack',.171,.168,2],
  semi:['#292c2d','#4d4541','#bad6a8','classic','wide',.173,.171,4],
};
export function cabinStyle(car){
  const [base,leather,accent,face,consoleShape,radius,flat,spokes]=interiors[car.id]??interiors[car.baseId]??interiors.kestrel;
  return {base,leather,accent,face,consoleShape,radius,flat,spokes,
    premium:['bentley-mulliner','mercedes-eqs','executive','limousine','summit','solstice'].includes(car.id),
    starlight:car.id==='limousine',badge:car.id==='vesper'?'LAMBORGHINI':car.name??'APEX'};
}

export function finishCabin(interior,style){
  const grain=document.createElement('canvas');grain.width=grain.height=128;
  const ctx=grain.getContext('2d');ctx.fillStyle='#828282';ctx.fillRect(0,0,128,128);
  let rng=28211;
  for(let i=0;i<4800;i++){
    rng=(Math.imul(rng,1664525)+1013904223)>>>0;
    const x=rng&127,y=(rng>>>8)&127;
    ctx.fillStyle=`rgba(${rng&1?'0,0,0':'255,255,255'},${.12+((rng>>>16)&255)/1200})`;
    ctx.fillRect(x,y,1+(rng%2),1);
  }
  if(style.premium){
    ctx.lineWidth=1.05;ctx.strokeStyle='rgba(12,12,12,.44)';
    for(let x=-128;x<256;x+=32){
      ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+128,128);ctx.stroke();
      ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x-128,128);ctx.stroke();
    }
  }
  const texture=new THREE.CanvasTexture(grain);texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(6,6);
  const seen=new Set();let used=false;
  interior.traverse(mesh=>{
    if(!mesh.isMesh)return;
    for(const mat of [].concat(mesh.material)){
      if(!mat?.color||seen.has(mat))continue;
      seen.add(mat);
      if(/^(seat|skin|headliner|door.?card|leather|trim.?leather)/i.test(mat.name)){
        mat.color.set(style.leather);mat.roughness=.49;mat.metalness=.02;
        if(!mat.bumpMap){mat.bumpMap=texture;mat.bumpScale=style.premium?.009:.005;mat.needsUpdate=true;used=true;}
      }else if(/^(plastic|trim|dash|console|steering|piano|carpet|stitch|speaker)/i.test(mat.name)){
        mat.color.set(/stitch/i.test(mat.name)?style.accent:style.base);
        mat.roughness=/piano/i.test(mat.name)?.24:.63;
        if(/dash|door|trim/i.test(mat.name)&&!mat.bumpMap){mat.bumpMap=texture;mat.bumpScale=.0021;mat.needsUpdate=true;used=true;}
      }
    }
  });
  if(!used)texture.dispose();
}
