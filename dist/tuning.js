import { clamp } from './data.js';

export const tuneOptions={
  livery:{label:'Fleet livery',choices:{
    factory:{label:'Original finish'},arctic:{label:'Arctic white',color:0xe6eced},ocean:{label:'Ocean blue',color:0x306381},
    graphite:{label:'Graphite',color:0x484e58},oxblood:{label:'Oxide red',color:0x963e3a},
  }},
  cabinFabric:{label:'Cab upholstery',choices:{
    factory:{label:'Original upholstery'},fab01:{label:'Factory weave'},fab02:{label:'Fine cloth'},fab03:{label:'Patterned cloth'},fab04:{label:'Alternate weave'},
  }},
  paint:{label:'Paint',choices:{
    factory:{label:'Factory color'}, vermilion:{label:'Vermilion',color:0xab2618}, marine:{label:'Marina blue',color:0x20466d},
    silver:{label:'Brushed silver',color:0xa3acb2}, pearl:{label:'Pearl white',color:0xcbd1cd},
    midnight:{label:'Midnight black',color:0x15181b}, forest:{label:'British green',color:0x173e33},
    saffron:{label:'Saffron',color:0xd19328}, violet:{label:'Twilight violet',color:0x503d70},
  }},
  finish:{label:'Finish',choices:{
    factory:{label:'Factory finish'}, gloss:{label:'Gloss',roughness:.17,metalness:.52,clearcoat:1},
    satin:{label:'Satin',roughness:.41,metalness:.37,clearcoat:.41}, matte:{label:'Matte',roughness:.76,metalness:.15,clearcoat:.04},
  }},
  rims:{label:'Wheel finish',choices:{
    factory:{label:'Factory wheels'}, graphite:{label:'Graphite',color:0x303943}, silver:{label:'Machined silver',color:0xb5bec3},
    bronze:{label:'Forged bronze',color:0x9b6437}, black:{label:'Gloss black',color:0x141619},
  }},
  tyres:{label:'Tire compound',choices:{
    street:{label:'Street',grip:1,wet:.19,loose:.77}, sport:{label:'Sport',grip:1.12,wet:.29,loose:.66},
    winter:{label:'Winter tires',grip:.95,wet:.05,loose:.84,snow:.76},
    wet:{label:'Rain tires',grip:.98,wet:-.075,loose:.79}, allterrain:{label:'All-terrain',grip:.92,wet:.16,loose:.93},
  }},
  gearbox:{label:'Final drive',choices:{
    standard:{label:'Standard',factor:1}, sprint:{label:'Short ratios',factor:1.10}, highway:{label:'Long ratios',factor:.91},
  }},
  steering:{label:'Steering response',choices:{smooth:{label:'Smooth',factor:.77},road:{label:'Road',factor:1},direct:{label:'Direct',factor:1.34}}},
  brakes:{label:'Brake bias',choices:{balanced:{label:'Balanced · 65% front',bias:.65},front:{label:'Front · 72%',bias:.72},rear:{label:'Rear · 58% front',bias:.58}}},
  tint:{label:'Window tint',choices:{clear:{label:'Factory glass',darken:0},smoke:{label:'Light smoke',darken:.22},dark:{label:'Dark smoke',darken:.44}}},
  exhaust:{label:'Exhaust note',choices:{stock:{label:'Stock',tone:1},touring:{label:'Quiet touring',tone:.58},sport:{label:'Sport',tone:1.42}}},
  chassis:{label:'Suspension',choices:{
    comfort:{label:'Comfort',response:.78,roll:1.25,height:.028}, road:{label:'Road',response:1,roll:1,height:0},
    track:{label:'Track',response:1.22,roll:.72,height:-.022},
  }},
};

export const factoryTune={livery:'factory',cabinFabric:'factory',paint:'factory',finish:'factory',rims:'factory',tyres:'street',gearbox:'standard',chassis:'road',steering:'road',brakes:'balanced',tint:'clear',exhaust:'stock'};

export function normalizeTune(source) {
  const result={...factoryTune};
  for(const [part,{choices}] of Object.entries(tuneOptions)) if(Object.hasOwn(choices,source?.[part])) result[part]=source[part];
  return result;
}

export function tuneCar(car,selection) {
  const tune=normalizeTune(selection);
  const compound=tuneOptions.tyres.choices[tune.tyres];
  const gears=tuneOptions.gearbox.choices[tune.gearbox];
  const setup=tuneOptions.chassis.choices[tune.chassis];
  return {...car,tune,grip:car.grip*compound.grip,gripWet:compound.wet,gripLoose:compound.loose,gripSnow:compound.snow??(tune.tyres==='allterrain'?.60:tune.tyres==='sport'?.35:.46),
    final:car.final*gears.factor,top:Math.round(car.top*clamp(1/gears.factor,.94,1.045)),
    steerResponse:(car.steerResponse??1)*tuneOptions.steering.choices[tune.steering].factor,brakeBias:tuneOptions.brakes.choices[tune.brakes].bias,
    tint:tuneOptions.tint.choices[tune.tint].darken,exhaust:tuneOptions.exhaust.choices[tune.exhaust].tone,
    suspensionResponse:setup.response,bodyRoll:(car.bodyRoll??1)*setup.roll,rideHeight:setup.height};
}

export function trafficTune(n){
  const hash=Math.imul(n.id+73,0x6c8e9cf5)>>>0;
  return {
    paint:['pearl','silver','marine','vermilion','midnight','saffron','forest'][n.paintIndex],
    tint:n.tint<-.25?'dark':n.tint>.45?'clear':'smoke',
    rims:['graphite','silver','bronze','black','factory'][hash%5],
    finish:['satin','gloss','gloss'][(hash>>>8)%3],
    steering:['road','smooth','direct','road'][(hash>>>12)%4],
    chassis:['comfort','road','road','track'][(hash>>>16)%4],
    tyres:hash%5?'street':'sport',gearbox:hash%4?'standard':'sprint'
  };
}
