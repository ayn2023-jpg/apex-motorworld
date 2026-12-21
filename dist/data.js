export const tracks = [
  { id: 'alpine', name: 'Alpine Pass', kind: 'Mountain', tag: 'Rain', weather: 'rain', seed: 211, width: 5.7,
    points: [[0,6,-383],[-3,9,-252],[17,15,-119],[78,29,12],[159,57,63],[178,73,132],[111,91,203],[29,113,272],[-72,104,298],[-106,87,222],[-188,55,170],[-230,34,66],[-176,28,-28],[-223,18,-145],[-264,11,-258],[-180,7,-368],[-88,5,-409]] },
  { id: 'canyon', name: 'Redline Canyon', kind: 'Desert', tag: 'Clear', weather: 'clear', seed: 572, width: 6.1,
    points: [[34,9,-405],[18,8,-235],[-26,18,-95],[-135,28,-29],[-176,43,55],[-120,61,170],[-15,77,246],[120,64,287],[235,52,235],[294,49,143],[264,39,42],[315,27,-68],[263,21,-159],[200,18,-204],[205,14,-321],[143,10,-410]] },
  { id: 'coast', name: 'Midnight Coast', kind: 'Coastal', tag: 'Night', weather: 'clear', seed: 937, width: 5.8,
    points: [[192,22,-440],[206,20,-290],[258,17,-157],[275,23,-19],[226,33,99],[267,37,210],[207,31,321],[90,28,355],[1,38,275],[-115,49,229],[-201,63,118],[-152,57,12],[-193,50,-108],[-166,35,-240],[-67,26,-350],[47,20,-397],[127,21,-452]] },
];

const specs = [
  ['vesper','Sport Car','sport-car','Mid-engine AWD',610,1520,319,680,8200,2.89,.38,.44,'#d36737','super','Your uploaded sports car, with animated wheels and a reconstructed driver’s cabin.'],
  ['kestrel','Sport Sedan','sport-sedan','Twin-turbo AWD',485,1720,286,625,7450,2.86,.345,.54,'#85939c','touring'],
  ['solstice','Grand Tourer','grand-tourer','Front-engine RWD',452,1695,276,555,7100,2.81,.35,.52,'#b69b73','gt'],
  ['apex','Mid-Engine Supercar','mid-engine-supercar','V8 RWD',598,1385,322,660,8450,2.64,.343,.44,'#e1b344','super'],
  ['flat-six','Rear-Engine Coupe','rear-engine-sports-coupe','Flat-six RWD',425,1440,295,490,7900,2.47,.35,.39,'#a482bc','super'],
  ['muscle','Muscle Coupe','muscle-coupe','V8 RWD',467,1768,269,630,6900,2.86,.354,.56,'#ef6e38','gt'],
  ['hatch','Hot Hatch','hot-hatchback','Turbo FWD',285,1325,247,395,6850,2.63,.329,.60,'#cf463e','touring'],
  ['executive','Executive Sedan','executive-sedan','Turbo RWD',330,1840,251,490,6750,2.98,.348,.53,'#49658f','gt'],
  ['range','Boxy Off-Roader','boxy-off-roader','All-terrain AWD',275,2110,183,465,6200,2.86,.405,.54,'#b99a70','touring'],
  ['summit','Luxury SUV','luxury-suv','V8 AWD',408,2290,238,640,6600,2.96,.382,.55,'#647d69','touring'],
  ['limousine','Luxury Limousine','luxury-limousine','V12 RWD',440,2440,242,640,6400,3.52,.364,.54,'#a27b7a','gt'],
  ['electric','Electric Fastback','electric-fastback','Dual-motor AWD',405,1915,245,610,12000,2.87,.35,.49,'#479c91','electric'],
  ['retro','Retro City Car','retro-city-car','Compact FWD',101,925,161,141,6650,2.32,.304,.60,'#7db6a7','gt'],
  ['c44','C44 Formula Car','c44','Single-seat RWD',850,798,348,610,12500,3.60,.36,.45,'#abf142','super','Your imported C44 with a centered single-seat cockpit and race instruments.'],
  ['delivery-truck','Delivery Truck','commercial-truck','Diesel RWD',260,5900,124,980,3350,3.99,.43,.44,'#a9bbc5','commercial'],
  ['city-bus','Zedone City Bus','commercial-bus','Transit diesel RWD',305,12600,100,1500,2750,7.49,.48,.43,'#16647c','commercial'],
  ['semi','DAF XF 2013','commercial-semi','Heavy diesel RWD',550,24100,146,2790,2600,8.40,.49,.34,'#39657b','commercial'],
  ['apex-van','Van','apex-van','Delivery van RWD',150,2050,155,330,4850,3.25,.36,.53,'#d9dedb','touring',null,5.05],
  ['bentley-mulliner','Bentley Mulliner','bentley-mulliner','Grand tourer AWD',650,2250,335,900,6200,2.85,.37,.55,'#7b8791','gt',null,4.85],
  ['lotus-77','Lotus 77','lotus-77','Formula One RWD',465,575,302,358,10500,2.63,.33,.42,'#1b2329','super',null,4.53],
  ['mercedes-eqs','Mercedes-Benz EQS','mercedes-eqs','Electric sedan AWD',516,2585,210,855,12000,3.21,.37,.50,'#b0bdd2','electric',null,5.22],
  ['mercedes-amg-gt','Mercedes-AMG GT','mercedes-amg-gt','Sports coupe RWD',503,1645,310,650,7000,2.63,.35,.47,'#a9b1b7','gt',null,4.55],
  ['mustang','Ford Mustang','mustang','V8 fastback RWD',450,1710,250,529,7300,2.72,.36,.55,'#af825d','gt',null,4.79],
  ['nissan-titan','Nissan Titan','nissan-titan','Full-size pickup AWD',400,2450,180,560,6000,3.55,.42,.55,'#637990','touring',null,5.79],
  ['tesla-model-x','Tesla Model X','tesla-model-x','Electric crossover AWD',532,2460,250,967,12000,2.97,.37,.49,'#bac8ca','electric',null,5.04],
  ['toyota-supra','Toyota Supra','toyota-supra','Turbo sports coupe RWD',382,1542,250,500,7000,2.47,.34,.51,'#c33c36','super',null,4.38],
];
export const cars=specs.map(([id,name,model,type,hp,mass,top,torque,redline,wheelbase,radius,front,shade,profile,description,importedLength])=>({
  id,name,model,type,hp,mass,top,torque,redline,wheelbase,radius,front,shade,profile,
  description:description||`${type} · Animated road wheels, steering and digital instruments.`,
  idle:profile==='electric'?220:profile==='commercial'?600:850,
  gears:profile==='electric'?[1]:profile==='commercial'?[7.78,5.41,3.86,2.71,1.91,1.39,1,.79]:[3.25,2.22,1.65,1.27,1.02,.84,.70],
  final:profile==='electric'?5.75:id==='semi'?3.72:profile==='commercial'?4.13:3.84,
  grip:profile==='super'?1.26:profile==='commercial'?.91:1.19,
  cdA:profile==='commercial'?id==='semi'?6.4:5.3:model.includes('suv')||model.includes('off-roader')?.98:.71,
  ...(importedLength?{importedLength}:{}),
  ...(profile==='commercial'?{commercial:model.slice(11),steerResponse:.62,bodyRoll:1.13}:{}),
}));

export const manhattan={id:'manhattan',name:'New York City',kind:'Open world',tag:'Five boroughs and two airports',weather:'dynamic'};
export const sapporo={id:'sapporo',name:'Sapporo',kind:'Open world',tag:'Central Sapporo · Hokkaido',weather:'clear'};
export const japanRegions=[
  sapporo,
  ...[['mutsu','Mutsu'],['ajigasawa','Ajigasawa'],['morioka','Morioka'],['miyako','Miyako'],['muroran','Muroran'],['sarabetsu','Sarabetsu']].map(([id,name])=>({...sapporo,id,name})),
];
export const japan={id:'japan',name:'Japan',kind:'Open world',tag:'Seven cities and towns',weather:'clear'};

export const cityDistricts=[
  'Financial District','SoHo & Village','Lower East Side','Chelsea','Midtown','East Midtown',
  'Upper West Side','Upper East Side','Morningside Heights','Central Harlem','East Harlem',
  'Washington Heights & Inwood','Central Park','Mott Haven','Hunts Point','Morrisania','Inwood Waterfront',
  'Greenpoint & Williamsburg','Brooklyn Heights','Bedford–Stuyvesant','Bushwick','East New York','Red Hook & Park Slope',
  'Crown Heights North','Crown Heights South','Bay Ridge','Bensonhurst','Borough Park','Coney Island','Flatbush',
  'Sheepshead Bay','Brownsville','East Flatbush','Canarsie','Highbridge','Fordham','Tremont','Kingsbridge','Riverdale',
  'Soundview','Throgs Neck','Pelham Bay','Wakefield','JFK Airport','LaGuardia Airport',
  'Sunset Park','Astoria','Long Island City & Sunnyside','Jackson Heights','Elmhurst & Corona',
  'Ridgewood & Maspeth','Forest Hills & Rego Park','Flushing & Whitestone',
  'Fresh Meadows & Jamaica Hills','Kew Gardens & Woodhaven','Ozone Park & Howard Beach',
  'Bayside & Douglaston','Jamaica & St. Albans','Cambria Heights & Laurelton','Rockaway',
  'St. George & North Shore','New Dorp & Mid-Island','Tottenville & South Shore',
];

export const qualityLevels = {
  performance:{ performance:true, ratio:1, shadow:512, terrain:112, scenery:.59, clouds:4, rain:270 },
  balanced:{ ratio:1, shadow:1024, terrain:128, scenery:.59, clouds:4, rain:270 },
  high:{ ratio:1.4, shadow:2048, terrain:170, scenery:1, clouds:5, rain:490 },
  ultra:{ ratio:2, shadow:3072, terrain:228, scenery:1.42, clouds:6, rain:800 },
};

export const viewDistances={compact:.72,standard:1,extended:1.45,panorama:1.9};

export const cameraNames = ['Chase', 'Cockpit', 'Hood'];
export const clamp = (v,min,max) => Math.max(min,Math.min(v,max));
export const mix = (a,b,t) => a+(b-a)*t;
export const mod = (v,n) => ((v%n)+n)%n;
export const wrapAngle = v => mod(v+Math.PI,Math.PI*2)-Math.PI;

export function random(seed) {
  let state=seed>>>0;
  return () => {
    state=(state*1664525+1013904223)>>>0;
    return state/4294967296;
  };
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const ms=Math.max(0,Math.floor(seconds*1000));
  return `${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`;
}
