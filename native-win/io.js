import {gunzipSync,strFromU8} from '../build/fflate.mjs';
export const decode=buffer=>strFromU8(new Uint8Array(buffer));
export async function bytes(file){
 const raw=globalThis.testRead?await globalThis.testRead(file):await new Promise((ok,fail)=>{
   const xhr=new XMLHttpRequest();
   xhr.open('GET',file.startsWith('https://')?file:'app:///assets/'+file,true);
   if(file.startsWith('https://')&&xhr.setRequestHeader){
     xhr.setRequestHeader('User-Agent','GrandTouring/1.9.34 (+https://github.com/ayn2023-jpg/apex-motorworld)');
     xhr.setRequestHeader('Referer','https://github.com/ayn2023-jpg/apex-motorworld');
   }
   xhr.responseType='arraybuffer';
   xhr.addEventListener('readystatechange',()=>{
     if(xhr.readyState!==4)return;
     try{if(xhr.status>=400||!xhr.response)fail(Error(file+' '+xhr.status));else ok(xhr.response)}
     catch(e){fail(e)}
   });
   xhr.addEventListener('error',()=>fail(Error('Cannot load '+file)));
   xhr.send();
 });
 const b=new Uint8Array(raw);
 return b[0]===31&&b[1]===139?gunzipSync(b).buffer:b.buffer;
}
