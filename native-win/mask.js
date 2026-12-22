// CPU raster for the original road/parcel lookup tables. No browser canvas.
export class Mask{
 constructor(n){this.n=n;this.p=new Uint32Array(n*n);this.s=1;}
 getContext(){return this}
 scale(s){this.s=s}
 color(css){const [r,g,b]=css.match(/\d+/g).map(Number);return r|g<<8|b<<16|0xff000000}
 fillRect(){this.p.fill(this.color(this.fillStyle))}
 getImageData(x,y,w){return {data:new Uint8Array(this.p.buffer,w===1?(y*this.n+x)*4:0,w===1?4:this.p.byteLength)}}
 beginPath(){this.paths=[]}
 moveTo(x,y){this.paths.push([[x*this.s,y*this.s]])}
 lineTo(x,y){this.paths.at(-1).push([x*this.s,y*this.s])}
 closePath(){}
 fill(){
   const rows=new Map(),c=this.color(this.fillStyle),n=this.n;
   for(const ring of this.paths)for(let a=ring.at(-1),i=0;i<ring.length;a=ring[i++]){
     const b=ring[i];
     for(let y=Math.max(0,Math.ceil(Math.min(a[1],b[1])-.5));y<n&&y+.5<Math.max(a[1],b[1]);y++){
       if(!rows.has(y))rows.set(y,[]);
       rows.get(y).push(a[0]+(y+.5-a[1])*(b[0]-a[0])/(b[1]-a[1]));
     }
   }
   for(const [y,x] of rows){
     x.sort((a,b)=>a-b);
     for(let i=1;i<x.length;i+=2)if(x[i]>0&&x[i-1]<n)this.p.fill(c,y*n+Math.max(0,Math.round(x[i-1])),y*n+Math.min(n,Math.round(x[i])));
   }
 }
 stroke(){
   const r=this.s*this.lineWidth/2,c=this.color(this.strokeStyle),n=this.n;
   for(const path of this.paths)for(let i=1;i<path.length;i++){
     const [x,y]=path[i-1],[u,v]=path[i],dx=u-x,dy=v-y;
     for(let j=Math.max(0,Math.floor(Math.min(y,v)-r));j<n&&j<=Math.max(y,v)+r;j++)
       for(let k=Math.max(0,Math.floor(Math.min(x,u)-r));k<n&&k<=Math.max(x,u)+r;k++){
         const t=Math.max(0,Math.min(1,((k+.5-x)*dx+(j+.5-y)*dy)/(dx*dx+dy*dy||1)));
         if((k+.5-x-t*dx)**2+(j+.5-y-t*dy)**2<=r*r)this.p[j*n+k]=c;
       }
   }
 }
}
