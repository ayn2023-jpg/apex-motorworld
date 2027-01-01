// Decode once away from the render loop. Only transfer packed attribute buffers.
const linear=Float32Array.from({length:256},(_,i)=>{
  const c=i/255;
  return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
});
async function read(file,transfers){
  const response=await fetch(new URL('./assets/interiors/'+file,import.meta.url));
  if(!response.ok)throw Error(file+' '+response.status);
  const data=await (file.endsWith('.gz')?new Response(response.body.pipeThrough(new DecompressionStream('gzip'))):response).json();
  for(const model of Object.values(data))for(const part of model.parts){
    part.p=Float32Array.from(part.p,v=>v/1000);
    part.n=new Int8Array(part.n);
    part.c=Float32Array.from(part.c,v=>linear[v]);
    part.idx=part.p.length/3>=65535?new Uint32Array(part.idx):new Uint16Array(part.idx);
    for(const attr of [part.p,part.n,part.c,part.idx])transfers.push(attr.buffer);
  }
  return data;
}
self.onmessage=async()=>{
  try{
    const transfers=[];
    const base=await read('furniture.json',transfers);
    const props=await read('props.gz',transfers);
    self.postMessage({base,props},transfers);
  }catch(error){self.postMessage({error:error.message});}
};
