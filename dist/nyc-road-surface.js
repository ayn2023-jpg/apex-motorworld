// The mesh and vehicle sample the same triangles, including the diagonal between grid points.
export const roadGridDivisions = 48;

export function triangulatedSurface(sample, interval) {
  return (x,z) => {
    const px=x/interval,pz=z/interval;
    const i=Math.floor(px),j=Math.floor(pz);
    const u=px-i,v=pz-j;
    const left=i*interval,top=j*interval;
    if(u===0&&v===0)return sample(left,top);
    const right=left+interval,bottom=top+interval;
    const b=sample(left,bottom),d=sample(right,top);
    if(u+v<=1)return (1-u-v)*sample(left,top)+v*b+u*d;
    return (1-u)*b+(u+v-1)*sample(right,bottom)+(1-v)*d;
  };
}
