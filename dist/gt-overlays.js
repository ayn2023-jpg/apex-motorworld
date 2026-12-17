import {mercator} from './world-sources.js';

export function applySpatialLayers(base,features,tile){
  const mappings={building:'building',building_part:'building',transportation:'transportation',
    infrastructure:'infrastructure',landcover:'landcover',water:'water',places:'places'};
  const replacement={};
  for(const [theme,items] of Object.entries(features)){
    const layer=mappings[theme];
    if(!layer||!Array.isArray(items))continue;
    for(const [i,item] of items.entries()){
      const g=item.geometry,p=item.properties??{};
      if(!g)continue;
      const point=([lon,lat])=>{
        const {u,v}=mercator(lat,lon);
        return {x:(u*16384-tile.x)*4096,y:(v*16384-tile.y)*4096};
      };
      const line=coords=>coords.map(point);
      const polygon=rings=>rings.map((ring,i)=>{
        const points=line(ring);
        const signed=points.reduce((value,a,j)=>{const b=points[(j+1)%points.length];return value+a.x*b.y-a.y*b.x;},0);
        return (signed>0)===(i===0)?points:points.reverse();
      });
      let type,geometry;
      switch(g.type){
        case 'Point':type=1;geometry=[[point(g.coordinates)]];break;
        case 'LineString':type=2;geometry=[line(g.coordinates)];break;
        case 'MultiLineString':type=2;geometry=g.coordinates.map(line);break;
        case 'Polygon':type=3;geometry=polygon(g.coordinates);break;
        case 'MultiPolygon':type=3;geometry=g.coordinates.flatMap(polygon);break;
        default:continue;
      }
      const use=String(p.primary_use??p.occupancy??p.subtype??p.class??'');
      const flags=JSON.stringify(p.flags??[]),levels=Number(p.num_floors);
      const estimated=/warehouse|industrial/.test(use.toLowerCase())?11:/commercial|retail/.test(use.toLowerCase())?8:8.5;
      const properties={...p,name:p.names?.primary??p.name,ref:p.routes?.[0]?.ref,
        class:p.class??p.subtype,'building:part':theme==='building_part',building:use,
        render_height:p.height??(levels>0?levels*3.2:estimated),render_min_height:p.min_height,
        brunnel:flags.includes('is_bridge')?'bridge':flags.includes('is_tunnel')?'tunnel':undefined,
        maxspeed:p.speed_limits?.[0]?.max_speed?.value};
      (replacement[layer]??=[]).push({type,properties,extent:4096,id:p.id??i,loadGeometry:()=>geometry});
    }
  }
  const result={...base};
  for(const [layer,items] of Object.entries(replacement)){
    if(!items.length)continue;
    result[layer]={length:items.length,feature:i=>items[i]};
  }
  return result;
}
