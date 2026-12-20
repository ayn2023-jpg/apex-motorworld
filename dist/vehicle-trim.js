import * as THREE from './vendor/three.module.js';

const bodyPaint=/carpaint|^M_PaintJob|^AMG_GT_Mango|^body$|^Textures_Body/i;
const modelXBody=/^(?:body|hood|boot_door|door_[fr][lr]|(?:rear)?buffer(?:_[fr]|main))$/i;
const modelXGlass=/^(?:door_(?:fixedglass|glass)(?:_roof)?_[fr][lr]|windscreen|backglass|bck_fixedglass|frontdoorsmllglassprt|topsmllglassprt1)$/i;
const lamp=/lamp|lights?|headlight|taillight|foglight/i;
const glazing=/window|windscreen|windshield|(?:^|_)glass(?:[_.]|$)|tint.glass/i;
const caliper=/caliper|brake.?pad|^brake\.00[1-4]$/i;
const disc=/brake.?disc|rotor/i;

function physical(source,name,color=source.color){
  return new THREE.MeshPhysicalMaterial({
    name,color,map:source.map,normalMap:source.normalMap,roughnessMap:source.roughnessMap,
    metalnessMap:source.metalnessMap,aoMap:source.aoMap,side:source.side,vertexColors:source.vertexColors,
    roughness:.27,metalness:.24,clearcoat:.82,clearcoatRoughness:.16,envMapIntensity:1.35,
  });
}

export function finishImportedTrim(model,car){
  const replacements=new Map(),retired=new Set();
  model.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const materials=[].concat(mesh.material);
    const next=materials.map(source=>{
      if(!source?.isMeshStandardMaterial)return source;
      const tesla=car.id==='tesla-model-x';
      const role=tesla&&modelXBody.test(mesh.name)||bodyPaint.test(source.name)?'paint':
        tesla&&modelXGlass.test(mesh.name)||!lamp.test(mesh.name+' '+source.name)&&glazing.test(source.name)?'glass':
        caliper.test(mesh.name)?'caliper':null;
      if(!role)return source;
      const key=source.uuid+role;
      if(!replacements.has(key)){
        const material=role==='paint'?physical(source,'Paint_Clearcoat',tesla?car.shade:source.color):
          role==='glass'?physical(source,'Glass',tesla?0x779ca9:source.color):
          physical(source,'Brake_Caliper',tesla?0xb82b28:source.color);
        if(role==='caliper'){material.clearcoat=.42;material.roughness=.34;}
        if(role==='glass'){material.opacity=tesla?.27:source.opacity;material.clearcoat=.3;}
        replacements.set(key,material);
      }
      retired.add(source);
      return replacements.get(key);
    });
    mesh.material=Array.isArray(mesh.material)?next:next[0];
  });
  model.traverse(mesh=>{if(mesh.isMesh)for(const material of [].concat(mesh.material))retired.delete(material);});
  for(const material of retired)material.dispose();
}

// Calipers move with the upright; only the disc and wheel rotate around the axle.
export function attachImportedBrakes(model,wheels){
  model.updateWorldMatrix(true,true);
  const parts=[];
  model.traverse(mesh=>{if(mesh.isMesh&&(caliper.test(mesh.name)||disc.test(mesh.name)))parts.push(mesh);});
  const center=new THREE.Vector3(),hub=new THREE.Vector3();
  for(const mesh of parts){
    new THREE.Box3().setFromObject(mesh).getCenter(center);
    let nearest=null,distance=Infinity;
    for(const wheel of wheels){
      wheel.pivot.getWorldPosition(hub);
      const gap=center.distanceTo(hub);
      if(gap<distance&&gap<Math.max(.19,wheel.clearance*.9)){nearest=wheel;distance=gap;}
    }
    if(nearest)(caliper.test(mesh.name)?nearest.pivot:nearest.spin).attach(mesh);
  }
}

export function modelXDoors(model){
  const doors=[];
  for(const [corner,side] of [['FL',1],['FR',-1],['RL',1],['RR',-1]]){
    const front=corner[0]==='F';
    const shell=model.getObjectByName('Door_'+corner);
    if(!shell)continue;
    const hinge=new THREE.Group(),fold=new THREE.Group();
    hinge.name='Door_Hinge_'+corner;
    hinge.position.set(side*(front?.66:.12),front?.68:1.17,front?-.21:-1.46);
    fold.position.set(front?0:side*.33,0,0);
    model.add(hinge);hinge.add(fold);
    const parts=front?
      [shell,model.getObjectByName('doorhandle00'+(side===1?2:3)),...['Door_Glass_','Door_Glass_Frame_','Door_FixedGlass_','Interior_Door_','Mirror_Top_','Mirror_glass_'].map(prefix=>model.getObjectByName(prefix+corner))]:
      [shell,...['Door_Glass_','Door_Glass_Frame_','Door_Handle_','Door_Interior_'].map(prefix=>model.getObjectByName(prefix+corner))];
    for(const part of parts)if(part)(front?hinge:fold).attach(part);
    const roof=model.getObjectByName('Door_Glass_Roof_'+corner);
    if(!front&&roof)hinge.attach(roof);
    doors.push({corner,hinge,fold,side,front});
  }
  return doors;
}

export function setModelXDoors(doors,frontOpen,rearOpen){
  for(const door of doors){
    const {hinge,fold,side,front}=door;
    hinge.rotation.y=front?side*frontOpen*1.03:0;
    hinge.rotation.z=front?0:side*rearOpen*1.38;
    fold.rotation.z=front?0:-side*rearOpen*.43;
  }
}
