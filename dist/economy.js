import {clamp,mix} from './data.js';

const specs={
  vesper:[18.5,15,23],kestrel:[17.2,19,27],solstice:[19,17,25],apex:[19.3,14,21],
  'flat-six':[16.9,18,24],muscle:[18.5,15,24],hatch:[12.4,22,28],executive:[17.4,22,31],
  range:[23.7,15,19],summit:[22.5,16,22],limousine:[21.1,13,20],retro:[9.2,31,40],electric:[82,3.9,3.35],
  'delivery-truck':[45,9,13],'city-bus':[105,4.3,6.1],semi:[160,5.1,7.2],
};
export const metersPerMile=1609.344;
export const toMph=3600/metersPerMile;

export function vehicleEconomy(car){
  const electric=car.profile==='electric';
  const [capacity,city,highway]=specs[car.id]??(electric?[75,3.7,3.2]:[16,20,28]);
  return {capacity,city,highway,electric,unit:electric?'kWh':'gal',rateUnit:electric?'mi/kWh':'MPG'};
}

export function useEnergy(profile,car,state,seconds,meters,pedal,braking,parked){
  const {capacity,electric,city,highway}=profile;
  const speed=Math.abs(state.v);
  const rev=clamp(state.rpm/car.redline,0,1.05);
  const miles=meters/metersPerMile;
  const reference=mix(city,highway,clamp((speed-12)/13,0,1));
  const hard=clamp((pedal-.30)*2,0,1.4)*(.54+rev*1.31);
  const drag=Math.max(0,(speed-30)/26)**2;
  const fuelCut=!electric&&pedal<.026&&rev>.22&&speed>6&&!parked;
  const idle=electric?.45:clamp(car.hp/1400,.19,.53)*(1+pedal*rev*7);
  const coast=electric?1-Math.min(.58,braking*.57):1;
  const draw=fuelCut?0:miles/reference*(1+hard+drag+(state.burnout??0)*3)*coast+idle*seconds/3600;
  const used=Math.min(state.fuel*capacity,draw);
  state.fuel=clamp(state.fuel-used/capacity,0,1);
  state.tripEnergy+=used;
  state.tripMeters+=meters;
  state.efficiency=state.tripEnergy>0&&state.tripMeters>=30?Math.min(electric?12:99.9,state.tripMeters/metersPerMile/state.tripEnergy):null;
  state.fuelAmount=state.fuel*capacity;
  return used;
}
