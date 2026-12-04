// Remove isolated survey spikes while preserving continuous grades and map edges.
export function softenGrade(heights,width,depth,step,units=1){
  const result=heights.slice();
  const cutoff=Math.max(1.45,step*.16)*units;
  for(let z=1;z<depth-1;z++){
    for(let i=z*width+1,end=(z+1)*width-1;i<end;i++){
      const x0=heights[i-1],x1=heights[i+1],z0=heights[i-width],z1=heights[i+width];
      const low=Math.min(x0,x1,z0,z1),high=Math.max(x0,x1,z0,z1);
      const h=heights[i];
      if(high-low>cutoff*1.6)continue;
      if(h>high+cutoff)result[i]=high+cutoff*.65;
      if(h<low-cutoff)result[i]=low-cutoff*.65;
    }
  }
  return result;
}
