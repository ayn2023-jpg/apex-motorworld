import {crossSection} from './road-rules.js';
import {clamp,wrapAngle} from './data.js';

const roadIndex=new WeakMap(),size=160;
const key=(x,z)=>Math.floor(x/size)*131072+Math.floor(z/size);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const interpolate=(a,b,t)=>({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t});
const heading=(a,b)=>Math.atan2(b.x-a.x,b.z-a.z);

// The borough exports can split the same junction into two point IDs.
// Join only dangling ends sharing identical survey coordinates and road level.
export function stitchJunctions(graph,getCell){
 if(!graph?.points?.length)return;
 const degree=new Uint16Array(graph.points.length),levels=new Map(),alias=new Map();
 for(const [a,b,,,,,level=0] of graph.edges){
   for(const i of [a,b]){
     degree[i]++;
     levels.set(i,levels.has(i)&&levels.get(i)!==level?null:level);
   }
 }
 const byXY=new Map();
 graph.points.forEach(([x,z],i)=>{
   if(!degree[i]||levels.get(i)==null)return;
   const k=x+','+z+','+levels.get(i),previous=byXY.get(k);
   if(previous===undefined){byXY.set(k,i);return;}
   if(degree[i]!==1&&degree[previous]!==1||![2,7].includes(getCell(x,z)))return;
   alias.set(i,previous);
 });
 for(const e of graph.edges)for(let j=0;j<2;j++)e[j]=alias.get(e[j])??e[j];
 roadIndex.delete(graph);
 return alias.size;
}

function engine(graph){
  if(roadIndex.has(graph))return roadIndex.get(graph);
  const points=graph.points.map(([x,z],id)=>({x,z,id})),adjacent=Array.from(points,()=>[]),buckets=new Map();
  for(const [a,b,mode,width,limit,priority,level,lanes] of graph.edges){
    const p=points[a],q=points[b],length=distance(p,q);
    if(length<.4)continue;
    if(mode!==2)adjacent[a].push([b,length]);
    if(mode!==1)adjacent[b].push([a,length]);
    const edge={a,b,mode,length,width,limit,priority,level,lanes};
    for(let x=Math.floor(Math.min(p.x,q.x)/size);x<=Math.floor(Math.max(p.x,q.x)/size);x++)
      for(let z=Math.floor(Math.min(p.z,q.z)/size);z<=Math.floor(Math.max(p.z,q.z)/size);z++){
        const id=x*131072+z;
        if(!buckets.has(id))buckets.set(id,[]);
        buckets.get(id).push(edge);
      }
  }
  const value={points,adjacent,buckets};roadIndex.set(graph,value);return value;
}

export function roadsInView(data,x,z,radius){
  const graph=data?.traffic;
  if(!graph?.points?.length||!graph.edges?.length)return [];
  const {buckets,points}=engine(graph),seen=new Set(),visible=[];
  for(let i=Math.floor((x-radius)/size);i<=Math.floor((x+radius)/size);i++){
    for(let j=Math.floor((z-radius)/size);j<=Math.floor((z+radius)/size);j++){
      for(const edge of buckets.get(i*131072+j)??[]){
        if(seen.has(edge))continue;
        seen.add(edge);visible.push([points[edge.a],points[edge.b],edge]);
      }
    }
  }
  return visible;
}

function project(point,a,b){
  const x=b.x-a.x,z=b.z-a.z;
  return clamp(((point.x-a.x)*x+(point.z-a.z)*z)/(x*x+z*z||1),0,1);
}

function snap(net,position){
  const edges=new Set(),k=key(position.x,position.z);
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(const edge of net.buckets.get(k+i*131072+j)??[])edges.add(edge);
  const candidates=[];
  for(const edge of edges){
    const a=net.points[edge.a],b=net.points[edge.b],t=project(position,a,b),pin=interpolate(a,b,t),gap=distance(pin,position);
    if(gap<95)candidates.push({edge,pin,t,gap});
  }
  candidates.sort((a,b)=>a.gap-b.gap);
  // Keep a few candidate lanes at intersections and divided roads.
  return candidates.filter(p=>p.gap<=candidates[0].gap+40).slice(0,12);
}

export function nearestStreet(data,point){
  if(!data.traffic?.edges?.length)return;
  return snap(engine(data.traffic),point)[0]?.pin;
}

export function orientRoadSpawn(data,point){
  const graph=data.traffic;
  if(!graph?.edges?.length)return point;
  const net=engine(graph),nearest=snap(net,point)[0];
  if(!nearest||nearest.gap>4.6||point.marina)return point;
  const {a,b,mode,width,limit,priority,lanes}=nearest.edge;
  const forward=heading(net.points[a],net.points[b]);
  const reverse=mode===2||!mode&&Math.abs(wrapAngle(forward-point.heading))>Math.PI*.5;
  const yaw=reverse?wrapAngle(forward+Math.PI):forward;
  const section=crossSection(width??6.8,!mode,priority===undefined?limit>=17.95:priority>=4,lanes,data.leftHandTraffic);
  for(const factor of [1,.85,.68]){
    const offset=section.offset*factor;
    const x=nearest.pin.x-Math.cos(yaw)*offset,z=nearest.pin.z+Math.sin(yaw)*offset;
    if(data.roadSurface?.(x,z,undefined,yaw)||[2,7].includes(data.getCell?.(x,z)))return {...point,x,z,heading:yaw};
  }
  return {...point,heading:yaw};
}

function heap(){
  const items=[];
  return {get length(){return items.length;},push(entry){
    let i=items.length;items.push(entry);
    while(i>0){const p=(i-1)>>1;if(items[p].priority<=entry.priority)break;items[i]=items[p];i=p;}
    items[i]=entry;
  },pop(){
    const first=items[0],last=items.pop();if(!items.length)return first;
    let i=0;
    while(i*2+1<items.length){let j=i*2+1;if(items[j+1]?.priority<items[j].priority)j++;
      if(last.priority<=items[j].priority)break;items[i]=items[j];i=j;}
    items[i]=last;return first;
  }};
}

function graphRoute(data,origin,target,reverseStart=false,avoid=null){
  const closed=(a,b)=>avoid&&a===avoid.from&&b===avoid.to;
  if(!data?.traffic?.edges?.length||!origin||!target)return null;
  if(distance(origin,target)<6)return [{x:origin.x,z:origin.z},{x:target.x,z:target.z}];
  const net=engine(data.traffic),starts=snap(net,origin),ends=snap(net,target);
  if(!starts.length||!ends.length)return null;
  const queue=heap(),scores=new Float64Array(net.points.length).fill(Infinity),parents=new Int32Array(net.points.length).fill(-1);
  const entry=new Map(),finish=new Map();
  let best=Infinity,result=null;
  for(const start of starts)for(const end of ends){
    if(start.edge!==end.edge||(end.t>start.t&&start.edge.mode===2)||(end.t<start.t&&start.edge.mode===1))continue;
    const forward=end.t>=start.t,{a,b}=start.edge;
    const from=forward?a:b,to=forward?b:a;
    if(closed(from,to))continue;
    const yaw=heading(net.points[from],net.points[to]);
    if(Math.abs(wrapAngle(yaw-(origin.yaw??yaw)))>1.42)continue;
    const cost=start.gap*4+end.gap*3+distance(start.pin,end.pin);
    if(cost<best){best=cost;result=[origin,{...start.pin,from,to},{...end.pin,from,to}];}
  }
  for(const end of ends){
    const {a,b,mode,length}=end.edge;
    const add=(from,to,cost)=>{
      if(closed(from,to))return;
      if(cost<(finish.get(from)?.cost??Infinity))finish.set(from,{cost,pin:{...end.pin,from,to}});
    };
    if(mode!==2)add(a,b,end.gap*3+length*end.t);
    if(mode!==1)add(b,a,end.gap*3+length*(1-end.t));
  }
  const estimate=id=>distance(net.points[id],target);
  for(const start of starts){
    const {a,b,mode,length}=start.edge;
    const add=(id,cost,reverse)=>{
      if(closed(reverse,id))return;
      const facing=Number.isFinite(origin.yaw)?Math.abs(wrapAngle(heading(net.points[reverse],net.points[id])-origin.yaw)):0;
      if(facing>1.42&&!reverseStart)return;
      cost+=start.gap*4+facing*12;
      if(cost>=scores[id])return;
      scores[id]=cost;queue.push({id,cost,priority:cost+estimate(id)});entry.set(id,{...start.pin,from:reverse,to:id});
    };
    if(mode!==1)add(a,length*start.t,b);
    if(mode!==2)add(b,length*(1-start.t),a);
  }
  while(queue.length){
    const {id,cost,priority}=queue.pop();
    if(cost!==scores[id])continue;
    if(priority>=best)break;
    const end=finish.get(id);
    if(end&&cost+end.cost<best){
      best=cost+end.cost;
      const route=[end.pin];
      let current=id;
      while(current!==-1){
        route.push(net.points[current]);
        if(parents[current]===-1)route.push(entry.get(current));
        current=parents[current];
      }
      route.push(origin);result=route.reverse();
    }
    for(const [id2,length] of net.adjacent[id]){
      if(closed(id,id2))continue;
      const next=cost+length;
      if(next>=scores[id2])continue;
      scores[id2]=next;parents[id2]=id;
      queue.push({id:id2,cost:next,priority:next+estimate(id2)});
    }
  }
  if(!result)return reverseStart?null:graphRoute(data,origin,target,true);
  return result.filter((point,i,all)=>i===0||point.from!==undefined||distance(point,all[i-1])>.35)
    .map(({x,z,id,from,to})=>({x,z,id,from,to}));
}

function pavedRoute(data,origin,target){
  const grid=4,cols=Math.ceil(data.meta.width/grid),rows=Math.ceil(data.meta.depth/grid),{minX,minZ}=data.meta;
  const coord=id=>({x:minX+(id%cols+.5)*grid,z:minZ+(Math.floor(id/cols)+.5)*grid});
  const paved=(x,z)=>[2,7].includes(data.getCell(x,z));
  function entrance(place){
    const sx=Math.floor((place.x-minX)/grid),sz=Math.floor((place.z-minZ)/grid);
    let best=null;
    for(let j=-10;j<=10;j++)for(let i=-10;i<=10;i++){
      const x=sx+i,z=sz+j,id=z*cols+x;
      if(x<0||z<0||x>=cols||z>=rows)continue;
      const p=coord(id),gap=distance(place,p);
      if(gap>(best?.gap??39)||!paved(p.x,p.z))continue;
      let clear=true;
      for(let f=0;f<1;f+=Math.min(1,1.8/(gap+.1))){
        const test=interpolate(place,p,f);
        if(![1,2,3,4,6,7].includes(data.getCell(test.x,test.z))){clear=false;break;}
      }
      if(clear)best={id,p,gap};
    }
    return best;
  }
  const start=entrance(origin),end=entrance(target);
  if(!start||!end)return null;
  const visited=new Map([[start.id,0]]),from=new Map(),queue=heap();
  queue.push({id:start.id,cost:0,priority:distance(start.p,end.p)});
  let steps=0;
  while(queue.length&&steps++<76000){
    const {id,cost}=queue.pop();
    if(visited.get(id)!==cost)continue;
    if(id===end.id){
      const route=[target];
      for(let node=id;node!=null;node=from.get(node))route.push(coord(node));
      route.push(origin);route.reverse();
      const line=[origin,route[1]];
      let i=1;
      while(i<route.length-2){
        let last=i+1;
        for(let j=i+2;j<Math.min(route.length-1,i+13);j++){
          const a=route[i],b=route[j],samples=Math.max(1,Math.ceil(distance(a,b)/2));
          let clear=true;
          for(let n=1;n<samples;n++){
            const p=interpolate(a,b,n/samples);
            if(!paved(p.x,p.z)){clear=false;break;}
          }
          if(clear)last=j;
        }
        line.push(route[last]);i=last;
      }
      return [...line,target].filter((p,i,all)=>!i||distance(p,all[i-1])>.2);
    }
    const u=id%cols,v=Math.floor(id/cols),p=coord(id);
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
      if(!(i||j)||u+i<0||u+i>=cols||v+j<0||v+j>=rows)continue;
      const next=id+i+j*cols,q=coord(next),nextCost=cost+grid*(i&&j?Math.SQRT2:1);
      if(nextCost>=(visited.get(next)??Infinity)||!paved(q.x,q.z))continue;
      const half=interpolate(p,q,.5);
      if(!paved(half.x,half.z))continue;
      visited.set(next,nextCost);from.set(next,id);
      queue.push({id:next,cost:nextCost,priority:nextCost+distance(q,end.p)});
    }
  }
  return null;
}

export function findRoadRoute(data,origin,target){
  if(!origin||!target)return null;
  return graphRoute(data,origin,target)??(data?.leftHandTraffic?pavedRoute(data,origin,target):null);
}

export function routeLength(points){
  let meters=0;for(let i=1;i<(points?.length??0);i++)meters+=distance(points[i-1],points[i]);return meters;
}

export function makeGuidance(data){
  let destination,path,rerouted=false,cursor=0,lastFix=-Infinity,failedAt=null;
  let obstruction=null,retry=0;
  function avoidEdge(from,to){
    if(from!=null&&to!=null)obstruction={from,to};
  }
  function reset(point){obstruction=null;retry=0;destination=point;path=null;cursor=0;failedAt=null;lastFix=-Infinity;}
  function update(position,time){
    if(!destination||position.flying)return null;
    const fallback={label:destination.name,points:null,meters:distance(position,destination),maneuver:'Follow waypoint · direct'};
    if(distance(position,path?.at(-1)??destination)<4)return {...fallback,meters:0,maneuver:'Arrived',drivePath:path,driveIndex:cursor};
    function progress(){
      let best=null;
      for(let i=Math.max(0,cursor-1);i<Math.min(path.length-1,cursor+14);i++){
        const point=interpolate(path[i],path[i+1],project(position,path[i],path[i+1])),gap=distance(point,position);
        const cost=gap+Math.max(0,i-cursor)*.6;
        if(!best||cost<best.cost)best={i,cost,gap,point};
      }
      return best;
    }
    if(obstruction&&time>=retry&&path){
      const alternate=graphRoute(data,position,destination,false,obstruction);
      retry=time+8000;obstruction=null;
      if(alternate&&routeLength(alternate)<routeLength(path)*3+150){
        path=alternate;cursor=0;lastFix=time;rerouted=true;
      }
    }
    let active=path?progress():null;
    if((!active||active.gap>17)&&time-lastFix>650&&(!failedAt||distance(failedAt,position)>22||time-lastFix>6500)){
      const next=findRoadRoute(data,position,destination);lastFix=time;
      if(next){rerouted=!!path;path=next;cursor=0;active=progress();failedAt=null;}
      else failedAt={x:position.x,z:position.z};
    }
    if(!active||active.gap>26)return fallback;
    cursor=Math.max(cursor,active.i);
    const points=[position,active.point,...path.slice(active.i+1)];
    let turnMeters=distance(active.point,path[active.i+1]),maneuver='Continue straight';
    for(let i=active.i+1;i<path.length-1;i++){
      const previous=heading(path[i-1],path[i]),next=heading(path[i],path[i+1]);
      const change=wrapAngle(next-previous);
      if(Math.abs(change)>.60&&distance(path[i-1],path[i])>2.8&&distance(path[i],path[i+1])>3){maneuver=Math.abs(change)>2.45?'Make a U-turn':change>0?'Turn left':'Turn right';break;}
      turnMeters+=distance(path[i],path[i+1]);
    }
    const meters=routeLength(points);
    return {avoidEdge,label:destination.name,points,meters,eta:meters/9.5,rerouted,maneuver,turnMeters,drivePath:path,driveIndex:active.i};
  }
  return {reset,update};
}
