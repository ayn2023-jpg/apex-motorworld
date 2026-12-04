export const fleet=[
  {id:'classic',name:'Classic widebody',length:70,mass:236000,wing:510,thrust:3.19,rotate:67,max:182,roll:.67},
  {id:'a320',name:'Airbus A320',length:37.57,mass:67500,wing:123,thrust:3.75,rotate:66,max:216,roll:.74},
  {id:'max8',name:'Boeing 737 MAX 8',length:39.52,mass:72000,wing:127,thrust:3.83,rotate:68,max:220,roll:.72},
  {id:'plane',name:'Narrowbody 39',length:39,mass:70000,wing:132,thrust:3.56,rotate:64,max:207,roll:.77},
  {id:'fleet1',name:'Regional Jet 33',length:33,mass:40500,wing:88,thrust:4.05,rotate:59,max:197,roll:.83},
  {id:'fleet2',name:'Long-Haul 74',length:74,mass:275000,wing:580,thrust:3.35,rotate:70,max:225,roll:.58},
  {id:'fleet3',name:'Passenger Jet 44',length:44,mass:83500,wing:153,thrust:3.61,rotate:65,max:209,roll:.73},
  {id:'fleet4',name:'Passenger Jet 48',length:48,mass:101000,wing:176,thrust:3.71,rotate:68,max:213,roll:.69},
  {id:'max8-x',modelId:'max8',name:'737 MAX 8 Experimental · 5,000 kt',length:39.52,mass:72000,wing:127,thrust:3.83,rotate:68,max:2572.22,roll:.48,experimental:true},
  {id:'a380-x',modelId:'fleet2',name:'A380 Experimental · 20,000 kt',length:72.72,mass:510000,wing:845,thrust:3.65,rotate:75,max:20000*1852/3600,roll:.55,experimental:true,unlimitedAltitude:true},
];

export const flapAngles=[0,10,20,35];
export const flapLimits=[Infinity,121,104,86];
