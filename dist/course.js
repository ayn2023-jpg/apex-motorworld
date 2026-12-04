import * as THREE from './vendor/three.module.js';
import { clamp, mix, mod } from './data.js';

export function buildCourse(spec) {
  const curve=new THREE.CatmullRomCurve3(spec.points.map(p=>new THREE.Vector3(...p)),true,'centripetal');
  curve.arcLengthDivisions=4000;
  const length=curve.getLength();
  const count=Math.ceil(length/2.1);
  const step=length/count;
  const samples=[];
  for (let i=0;i<count;i++) {
    const p=curve.getPointAt(i/count);
    const t=curve.getTangentAt(i/count);
    const heading=Math.atan2(t.x,t.z);
    samples.push({x:p.x,y:p.y,z:p.z,heading,rx:Math.cos(heading),rz:-Math.sin(heading),slope:t.y,s:i*step});
  }
  for (let i=0;i<count;i++) {
    const before=samples[mod(i-4,count)].heading;
    const after=samples[(i+4)%count].heading;
    const turn=mod(after-before+Math.PI,Math.PI*2)-Math.PI;
    samples[i].bank=clamp(-turn*.22,-.083,.083);
  }
  const cell=44;
  const lookup=new Map();
  for (let i=0;i<count;i++) {
    const p=samples[i];
    const cx=Math.floor(p.x/cell),cz=Math.floor(p.z/cell);
    for (let x=cx-1;x<=cx+1;x++) {
      for (let z=cz-1;z<=cz+1;z++) {
        const key=x*4096+z;
        if (!lookup.has(key)) lookup.set(key,[]);
        lookup.get(key).push(i);
      }
    }
  }
  function nearest(x,z,wide=false) {
    const group=lookup.get(Math.floor(x/cell)*4096+Math.floor(z/cell));
    if (!group&&!wide) return null;
    let index=0,distance=Infinity;
    const n=group?group.length:count;
    for (let j=0;j<n;j++) {
      const i=group?group[j]:j;
      const p=samples[i],dx=x-p.x,dz=z-p.z;
      const ds=dx*dx+dz*dz;
      if (ds<distance) { distance=ds; index=i; }
    }
    return index;
  }
  function sample(s) {
    const slot=mod(s,length)/step;
    const i=Math.floor(slot);
    const a=samples[i],b=samples[(i+1)%count],f=slot-i;
    const rx=mix(a.rx,b.rx,f),rz=mix(a.rz,b.rz,f);
    return {x:mix(a.x,b.x,f),y:mix(a.y,b.y,f),z:mix(a.z,b.z,f),heading:Math.atan2(-rz,rx),rx,rz,bank:mix(a.bank,b.bank,f),slope:mix(a.slope,b.slope,f),s:mod(s,length)};
  }
  function locate(x,z) {
    const p=samples[nearest(x,z,true)];
    const approx=p.s+(x-p.x)*(-p.rz)+(z-p.z)*p.rx;
    const q=sample(approx);
    q.offset=(x-q.x)*q.rx+(z-q.z)*q.rz;
    return q;
  }
  return {spec,curve,length,samples,step,nearest,sample,locate};
}
