import {mercator} from './world-sources.js';

export const gtCities={miami:'Miami',minneapolis:'Minneapolis',nyc:'NYC'};
const airportCodes={miami:['KMIA'],minneapolis:['KMSP'],nyc:['KJFK','KLGA']};
async function airportData(signal){
  const response=await fetch(new URL('./gt-airports.json',import.meta.url),{signal});
  return response.ok?await response.json():{};
}

export async function gtPack(city,signal){
  if(!Object.hasOwn(gtCities,city))throw Error('Unknown demo city');
  const base=new URL('./demo_tiles/'+city+'/',import.meta.url);
  const response=await fetch(new URL('manifest.json',base),{signal});
  if(!response.ok)throw Error('The '+gtCities[city]+' demo pack could not load.');
  const manifest=await response.json(),cells=new Set(manifest.tiles.map(pair=>pair.join('/')));
  const airports=await airportData(signal);
  const supported=(x,y)=>cells.has(x+'/'+y);
  function status(lat,lon){
    const {u,v}=mercator(lat,lon),x=u*16384,y=v*16384,c=Math.floor(x),r=Math.floor(y);
    if(!supported(c,r))return 'Outside the demo area · turn back';
    if(!supported(c-1,r)&&x-c<.17||!supported(c+1,r)&&x-c>.83||
       !supported(c,r-1)&&y-r<.17||!supported(c,r+1)&&y-r>.83)return 'Demo area ends ahead · turn back';
    return '';
  }
  return {kind:'demo',city,name:gtCities[city],starts:manifest.starts,supported,status,
    airports:Object.fromEntries(airportCodes[city].filter(code=>airports[code]).map(code=>[code,airports[code]])),
    tile(kind,x,y){return new URL(kind+'/14/'+x+'/'+y+(kind==='vector'?'.pbf.gz':'.png'),base).href;}};
}

export async function gtFull(server,status){
  return {kind:'full',name:'Full US App',starts:[[40.7128,-74.006,'New York City'],
    [25.7617,-80.1918,'Miami'],[44.9778,-93.265,'Minneapolis'],
    [34.054,-118.244,'Los Angeles'],[21.307,-157.858,'Honolulu'],[61.217,-149.90,'Anchorage']],
    supported:()=>true,spatial:!!status.spatial,airports:await airportData(),
    tile(kind,x,y,z=14){return new URL('/api/tiles/'+kind+'/'+z+'/'+x+'/'+y,server).href;}};
}
