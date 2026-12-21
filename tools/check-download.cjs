const {mkdtemp,rm,readFile,writeFile}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {createServer}=require('node:http');
const {createHash}=require('node:crypto');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const {fetchSetup}=require('../desktop/windows-updates.cjs');
async function main(){
  const payload=Buffer.from('GT 1:1 test fixture for a verified resumed Setup');
  let requested,ignoreRange=false;
  const server=createServer((req,res)=>{
    requested=req.headers.range;
    if(requested&&!ignoreRange){
      const offset=Number(/\d+/.exec(requested)[0]);
      res.writeHead(206,{'Content-Range':`bytes ${offset}-${payload.length-1}/${payload.length}`});
      res.end(payload.subarray(offset));
    }else res.end(payload);
  });
  const folder=await mkdtemp(join(tmpdir(),'gt-download-'));
  try{
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const file=join(folder,'test.exe');
    const setup={url:`http://127.0.0.1:${server.address().port}`,size:payload.length,
      sha:createHash('sha256').update(payload).digest('hex')};
    const signal=new AbortController().signal;
    const verify=async()=>fetchSetup(setup,file,signal,()=>{},()=>{});
    await writeFile(file,payload.subarray(0,14));
    await verify();
    assert.equal(requested,'bytes=14-');
    assert.deepEqual(await readFile(file),payload);
    await writeFile(file,payload.subarray(0,14));
    ignoreRange=true;
    await verify();
    assert.deepEqual(await readFile(file),payload);
    await writeFile(file,Buffer.alloc(payload.length,1));
    await assert.rejects(verify,/verification/);
    await assert.rejects(readFile(file),{code:'ENOENT'});
    console.log('Resume, full-response fallback, and mandatory checksum verified.');
  }finally{server.close();await rm(folder,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
