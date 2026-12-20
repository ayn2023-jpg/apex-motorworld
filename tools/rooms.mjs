import {randomBytes} from 'node:crypto';

const rooms=new Map();
const memberLifetime=45_000;
const maxRoomSize=12;
const regions=new Set(['us-east','us-midwest','us-west']);
const allowedOrigin=process.env.APEX_ROOM_ORIGIN||'';

function send(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}

async function readBody(req){
  const parts=[];
  let size=0;
  for await(const part of req){
    size+=part.length;
    if(size>2048)throw new Error('Room request is too large.');
    parts.push(part);
  }
  const body=JSON.parse(Buffer.concat(parts).toString());
  if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('Invalid room request.');
  return body;
}

function clean(text,limit){
  return String(typeof text==='string'?text:'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,limit);
}

function playerPose(pose){
  if(!pose||typeof pose.region!=='string'||!/^[a-z0-9-]{1,30}$/.test(pose.region))return null;
  if(![pose.x,pose.y,pose.z,pose.yaw].every(Number.isFinite))return null;
  if(Math.abs(pose.x)>35e6||Math.abs(pose.z)>35e6||Math.abs(pose.y)>30_000)return null;
  return {region:pose.region,x:pose.x,y:pose.y,z:pose.z,yaw:pose.yaw%(2*Math.PI),
    type:['car','boat','plane'].includes(pose.type)?pose.type:'car'};
}

export async function handleRooms(req,res,host){
  const origin=req.headers.origin;
  const local=origin===`http://${host}`||origin===`https://${host}`;
  if(origin&&!local&&origin!==allowedOrigin){send(res,403,{error:'This game origin cannot use the room server.'});return;}
  if(origin){
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Vary','Origin');
  }
  if(req.method==='OPTIONS'){
    res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'}).end();
    return;
  }
  if(req.method!=='POST'){send(res,405,{error:'Room requests use POST.'});return;}
  let body;
  try{body=await readBody(req);}catch{send(res,400,{error:'Invalid room request.'});return;}
  const now=Date.now();
  for(const [code,room] of rooms){
    for(const [token,member] of room.members)if(now-member.seen>memberLifetime)room.members.delete(token);
    if(!room.members.size)rooms.delete(code);
  }

  let code=typeof body.code==='string'?body.code.toUpperCase():'';
  let room=rooms.get(code);
  if(['create','join','quick'].includes(body.action)){
    const region=body.region??'us-east';
    if(!regions.has(region)){send(res,400,{error:'Choose a supported matchmaking region.'});return;}
    if(body.action==='quick'){
      const match=[...rooms.entries()].find(([,candidate])=>candidate.public&&candidate.region===region&&candidate.members.size<maxRoomSize);
      [code,room]=match??['',undefined];
    }
    if(body.action==='create'||body.action==='quick'&&!room){
      if(rooms.size>=256){send(res,503,{error:'The room server is full.'});return;}
      do{code=randomBytes(4).toString('hex').toUpperCase();}while(rooms.has(code));
      room={members:new Map(),messages:[],cursor:0,region,public:body.action==='quick'};
      rooms.set(code,room);
    }
    if(!room){send(res,404,{error:'Room code not found.'});return;}
    if(room.region!==region){send(res,409,{error:'Select the region where the room was created.'});return;}
    if(room.members.size>=maxRoomSize){send(res,409,{error:'This room is full.'});return;}
    const token=randomBytes(24).toString('base64url');
    const member={id:randomBytes(6).toString('hex'),name:clean(body.name,24)||'Driver',seen:now,updateAt:0,chatAt:0,pose:null};
    room.members.set(token,member);
    send(res,200,{code,token,region,players:room.members.size,cursor:room.cursor});return;
  }
  if(!['sync','leave'].includes(body.action)){send(res,400,{error:'Unknown room action.'});return;}
  const member=room?.members.get(body.token);
  if(!member){send(res,404,{error:'Room membership expired.'});return;}
  if(body.action==='leave'){
    room.members.delete(body.token);
    if(!room.members.size)rooms.delete(code);
    send(res,200,{});return;
  }
  if(now-member.updateAt<85){send(res,429,{error:'Room updates are arriving too quickly.'});return;}
  member.seen=member.updateAt=now;
  member.pose=playerPose(body.pose);
  const message=body.chat===true?clean(body.message,240):'';
  if(message&&now-member.chatAt>=800){
    member.chatAt=now;
    room.messages.push({id:++room.cursor,name:member.name,text:message});
    if(room.messages.length>32)room.messages.shift();
  }
  const peers=[...room.members.values()].filter(peer=>peer!==member&&peer.pose).map(peer=>({id:peer.id,...peer.pose}));
  const messages=body.chat===true?room.messages.filter(message=>message.id>(Number(body.cursor)||0)):[];
  send(res,200,{players:room.members.size,peers,messages,cursor:room.cursor});
}
