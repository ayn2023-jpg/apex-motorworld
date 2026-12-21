import {Vector3,Matrix4} from './vendor/three.module.js';

// Four-stroke firing order, induction mix, resonator cut-off and harmonic family.
// Electric voices instead follow a motor speed multiplier and inverter harmonics.
const voices={
  vesper:[12,.42,1.45,'race'],kestrel:[6,.56,1.1,'turbo'],solstice:[8,.37,.95,'eight'],
  apex:[8,.56,1.42,'race'],'flat-six':[6,.67,1.3,'boxer'],muscle:[8,.26,.8,'eight'],
  hatch:[4,.74,1.16,'turbo'],executive:[6,.35,.8,'turbo'],range:[6,.39,.72,'six'],
  summit:[8,.33,.89,'eight'],limousine:[12,.22,.73,'six'],electric:[1.7,.36,1.08,'motor'],
  retro:[4,.54,.91,'four'],c44:[6,.76,1.8,'race'],'lotus-77':[8,.64,1.64,'race'],
  'apex-van':[4,.45,.79,'diesel'],'delivery-truck':[6,.53,.82,'diesel'],
  semi:[6,.66,.61,'diesel'],'city-bus':[6,.38,.70,'diesel'],
  'bentley-mulliner':[12,.28,.78,'six'],'mercedes-eqs':[2.36,.21,.86,'motor'],
  'mercedes-amg-gt':[8,.52,1.08,'eight'],mustang:[8,.47,1.03,'eight'],
  'nissan-titan':[8,.42,.75,'eight'],'tesla-model-x':[2.1,.30,.99,'motor'],
  'toyota-supra':[6,.69,1.22,'turbo']
};
export const harmonics={
  eight:[0,1,.26,.67,.23,.32,.12,.17,.08],six:[0,1,.45,.17,.24,.09,.1,.03],
  four:[0,1,.75,.46,.34,.21,.14],turbo:[0,1,.42,.32,.18,.16,.13,.06,.06],
  boxer:[0,1,.14,.71,.35,.15,.38,.16,.08],race:[0,1,.64,.45,.37,.31,.29,.24,.17,.13,.1,.09],
  diesel:[0,1,.82,.31,.62,.28,.38,.31,.21,.12,.17,.09],motor:[0,1,.045,.012,.005]
};
export const voiceFor=car=>voices[car.baseId??car.id]??(car.profile==='electric'?voices.electric:voices.kestrel);

// Fallback measurements for bodies whose pipes were fused to the bumper on export.
// Lateral fractions are relative to body width, followed by height and rear setback.
const outlets={
  vesper:[[0],.39,.49],c44:[[0],.54,.445],'lotus-77':[[-.115,.115],.28,.489],
  'apex-van':[[.31],.24,.48],'nissan-titan':[[-.43],.36,.433],
  'mercedes-amg-gt':[[-.324,.324],.325,.477],'bentley-mulliner':[[-.325,.325],.31,.481],
  'toyota-supra':[[-.324,.324],.32,.475],mustang:[[-.309,.309],.30,.48],
  'delivery-truck':[[.39],.39,.43],'city-bus':[[-.35],.57,.5],semi:[[.39],.61,.125],
  retro:[[.27],.23,.489],hatch:[[-.27,.27],.26,.49],range:[[-.36],.35,.47]
};
export function exhaustSockets(visual){
  const {car,size,body,root}=visual;
  if(car.profile==='electric')return [];
  const id=car.baseId??car.id,points=[],p=new Vector3(),matrix=new Matrix4();
  root.updateMatrixWorld(true);
  const inverse=(body??root).matrixWorld.clone().invert();
  // Find the outlet lip in body space once. Never scan vertices during a frame.
  (body??root).traverse(o=>{
    if(!o.isMesh||!/exhaust|exhurst|tailpipe|muffler/i.test(o.name+' '+o.material?.name))return;
    const attr=o.geometry.attributes.position;
    matrix.multiplyMatrices(inverse,o.matrixWorld);
    for(let i=0;i<attr.count;i++){
      p.fromBufferAttribute(attr,i).applyMatrix4(matrix);
      if(p.z< -size.length*.37&&p.y>.06&&p.y<.91)points.push(p.clone());
    }
  });
  if(points.length){
    const back=points.reduce((z,p)=>Math.min(z,p.z),0);
    const lip=points.filter(p=>p.z<back+.036).sort((a,b)=>a.x-b.x);
    const clusters=[];
    for(const v of lip){
      let b=clusters.at(-1);
      if(!b||v.x>b.max.x+.045){b={min:v.clone(),max:v.clone()};clusters.push(b);}
      b.min.min(v);b.max.max(v);
    }
    if(clusters.length<=4)return clusters.map(b=>b.min.lerp(b.max,.5).setZ(back-.012));
  }
  const [sides,y,depth]=outlets[id]??[[-.31,.31],.305,.488];
  return sides.map(x=>new Vector3(size.width*x,y,-size.length*depth));
}
