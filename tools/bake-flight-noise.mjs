// Offline, periodic noise fields. No per-frame cellular searches.
import {writeFileSync} from 'node:fs';
let seed=34724;
const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
const path=name=>new URL('../dist/assets/gt-materials/'+name+'.bin',import.meta.url);
const size=96,field=new Float32Array(size**3*2);
for(const [n,weight] of [[4,.54],[8,.27],[16,.13],[32,.06]]){
  const points=Float32Array.from({length:n**3*6},random);
  for(let i=0;i<points.length;i+=6){
    const a=points[i+3]*Math.PI*2,h=points[i+4]*2-1,r=Math.sqrt(1-h*h);
    points.set([r*Math.sin(a),r*Math.cos(a),h],i+3);
  }
  const fade=t=>t*t*t*(10+t*(6*t-15));
  for(let i=0;i<size**3;i++){
    const x=i%size*n/size,y=Math.floor(i/size)%size*n/size,z=Math.floor(i/(size*size))*n/size;
    const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z);
    const u=fade(x-ix),v=fade(y-iy),w=fade(z-iz);
    let nearest=2,gradient=0;
    for(let c=-1;c<=1;c++)for(let b=-1;b<=1;b++)for(let a=-1;a<=1;a++){
      const j=6*((ix+a+n)%n+n*((iy+b+n)%n+n*((iz+c+n)%n)));
      const dx=x-ix-a,dy=y-iy-b,dz=z-iz-c;
      nearest=Math.min(nearest,(dx-points[j])**2+(dy-points[j+1])**2+(dz-points[j+2])**2);
      if(a>=0&&b>=0&&c>=0)gradient+=(a?u:1-u)*(b?v:1-v)*(c?w:1-w)*(dx*points[j+3]+dy*points[j+4]+dz*points[j+5]);
    }
    field[i*2]+=weight*(.5+gradient*1.55);
    field[i*2+1]+=weight*(1.18-1.3*Math.sqrt(nearest));
  }
}
writeFileSync(path('billows'),Uint8Array.from(field,x=>Math.round(255*Math.max(0,Math.min(1,x)))));
// Rank samples by minimum local Gaussian energy on a torus.
const mask=new Uint8Array(4096),energy=Float64Array.from(mask,()=>random()*1e-7);
for(let rank=0;rank<4096;rank++){
  let p=0;
  for(let i=1;i<4096;i++)if(energy[i]<energy[p])p=i;
  mask[p]=rank>>4;energy[p]=Infinity;
  for(let y=-8;y<=8;y++)for(let x=-8;x<=8;x++)
    energy[((p+x)&63)+64*(((p>>6)+y)&63)]+=Math.exp(-(x*x+y*y)/4.1);
}
writeFileSync(path('flight-blue'),mask);
