import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {realpath,stat} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {handleRooms} from './rooms.mjs';

const root=fileURLToPath(new URL('../dist',import.meta.url));
const defaultPack=fileURLToPath(new URL('../asset-pack',import.meta.url));
const pack=await realpath(process.env.APEX_ASSET_PACK||defaultPack).catch(()=>null);
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json',
  '.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ttf':'font/ttf','.txt':'text/plain',
  '.glb':'model/gltf-binary','.gz':'application/gzip','.bin':'application/octet-stream'};
const host=process.env.APEX_HOST||'127.0.0.1';
const port=Number(process.env.APEX_PORT??4138);

async function findAsset(directory,path) {
  const candidate=resolve(directory,'.'+path);
  if(!candidate.startsWith(directory+sep))return null;
  const file=await realpath(candidate).catch(()=>null);
  if(!file?.startsWith(directory+sep))return null;
  const info=await stat(file).catch(()=>null);
  return info?.isFile()?{file,size:info.size}:null;
}

function parseRange(value,size){
  const match=/^bytes=(\d*)-(\d*)$/.exec(value);
  if(!match||!size||!match[1]&&!match[2])return null;
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&start<=end&&start<size?{start,end}:null;
}

createServer(async (req,res)=>{
  try{
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(path==='/api/rooms'){await handleRooms(req,res,req.headers.host);return;}
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405,{Allow:'GET, HEAD'}).end();return;}
    const requested=path==='/'?'/index.html':path;
    const local=pack&&requested.startsWith('/assets/')?await findAsset(pack,requested):null;
    const asset=local??await findAsset(root.replace(/[\\/]$/,''),requested);
    if(!asset){res.writeHead(404).end();return;}
    const {file,size}=asset;
    const range=req.headers.range?parseRange(req.headers.range,size):null;
    if(req.headers.range&&!range){res.writeHead(416,{'Content-Range':'bytes */'+size}).end();return;}
    const headers={'Content-Type':mime[extname(file)]??'application/octet-stream','Accept-Ranges':'bytes',
      'Content-Length':range?range.end-range.start+1:size,'Cache-Control':'no-cache'};
    if(range)headers['Content-Range']='bytes '+range.start+'-'+range.end+'/'+size;
    res.writeHead(range?206:200,headers);
    if(req.method==='HEAD'){res.end();return;}
    createReadStream(file,range??undefined).on('error',()=>res.destroy()).pipe(res);
  }catch{if(!res.headersSent)res.writeHead(404).end();else res.destroy();}
}).listen(port,host,function(){
  console.log('Apex Motorworld: http://'+host+':'+this.address().port);
  if(pack)console.log('Full-quality assets: '+pack);
});
