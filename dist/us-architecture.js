import * as T from './vendor/three.module.js';

// Material families also select genuinely different bay and floor construction.
export const ROW=0, STONE=1, GLASS=2, RIBBON=3, LOFT=4, HOUSE=5, SHED=6, BALCONY=7;
export function architecture(tags,id,ring,tile,height) {
  const area=Math.abs(ring.reduce((a,p,i)=>{const q=ring[(i+1)%ring.length];return a+p[0]*q[1]-q[0]*p[1];},0))*.5;
  let hash=2166136261;
  const key=String(id??[tile.x,tile.y,Math.round(ring[0][0]),Math.round(ring[0][1])].join('/'));
  for(let i=0;i<key.length;i++)hash=Math.imul(hash^key.charCodeAt(i),16777619);
  hash=Math.imul(hash^(hash>>>16),2246822507);
  const seed=((hash^(hash>>>13))>>>0)/4294967296;
  const use=[tags.building,tags.class,tags.use,tags['building:use'],tags['building:material']].join(' ').toLowerCase();
  let kind;
  if(/warehouse|industrial|hangar|supermarket/.test(use))kind=SHED;
  else if(/detached|bungalow|house\b|cabin/.test(use)&&height<17)kind=HOUSE;
  else if(/glass/.test(use))kind=GLASS;
  else if(/brick/.test(use))kind=height>16?LOFT:ROW;
  else if(/apartments|residential|hotel/.test(use)&&height>19)kind=seed<.54?BALCONY:STONE;
  else if(height>50)kind=seed<.31?STONE:seed<.60?GLASS:seed<.86?RIBBON:BALCONY;
  else if(height>18)kind=seed<.36?LOFT:seed<.60?STONE:seed<.84?RIBBON:BALCONY;
  else if(area<205&&height<12)kind=HOUSE;
  else if(area>1800&&height<14)kind=SHED;
  else kind=seed<.44?ROW:seed<.73?LOFT:STONE;
  const levels=Number(tags['building:levels']??tags.levels);
  const floor=levels>0?T.MathUtils.clamp(height/levels,2.45,5.5):[3.05,3.65,3.85,3.55,3.62,2.95,5.2,3.12][kind]*(.95+.12*seed);
  const bay=[2.35,3.15,1.58,2.75,3.48,3.1,5.6,3.52][kind]*(.85+.30*seed);
  return {kind,seed,bay,floor,area};
}

export function wallEdges(ring,base,top,profile,size) {
  const edges=[];
  const signed=ring.reduce((v,p,i)=>{const q=ring[(i+1)%ring.length];return v+p[0]*q[1]-q[0]*p[1];},0);
  const outward=signed>0?1:-1;
  for(let i=0;i<ring.length;i++){
    const [x,z]=ring[i],[xx,zz]=ring[(i+1)%ring.length],length=Math.hypot(xx-x,zz-z);
    if(length<2||(x===xx&&(x===0||x===size))||(z===zz&&(z===0||z===size)))continue;
    const tx=(xx-x)/length,tz=(zz-z)/length;
    edges.push({x,z,tx,tz,nx:tz*outward,nz:-tx*outward,length,base,top,profile});
  }
  return edges;
}

// Only nearby walls need solid reveals. The same metre-space bay grid is drawn by the distant shader.
export function facadeRelief(scene){
  const root=new T.Group(),material=new T.MeshStandardMaterial({roughness:.72,metalness:.14});
  const mesh=new T.InstancedMesh(new T.BoxGeometry(1,1,1),material,16000);
  mesh.name='Streamed facade detail';mesh.count=0;mesh.frustumCulled=false;mesh.receiveShadow=true;
  root.add(mesh);scene.add(root);
  const transform=new T.Object3D(),color=new T.Color(),last=new T.Vector3(Infinity,0,0);
  let version=-1;
  function update(p,tiles,revision){
    if(last.distanceToSquared(p)<12*12&&version===revision)return;
    version=revision;last.copy(p);root.position.copy(p);mesh.count=0;
    const near=[];
    for(const t of tiles){
      if(!t.features||p.x<t.ox-190||p.z<t.oz-190||p.x>t.ox+t.size+190||p.z>t.oz+t.size+190)continue;
      const lx=p.x-t.ox,lz=p.z-t.oz;
      for(const e of t.features.walls){
        const along=T.MathUtils.clamp((lx-e.x)*e.tx+(lz-e.z)*e.tz,0,e.length);
        const side=(lx-e.x)*e.nx+(lz-e.z)*e.nz;
        if(side < -2)continue;
        const d=Math.hypot(lx-e.x-e.tx*along,lz-e.z-e.tz*along,Math.max(e.base-p.y,0,p.y-e.top));
        if(d<160)near.push({e,t,d,along});
      }
    }
    near.sort((a,b)=>a.d-b.d);
    for(const {e,t,d,along} of near){
      if(mesh.count>=mesh.instanceMatrix.count)break;
      const {kind,seed,floor,bay}=e.profile;
      const x=t.ox+e.x-p.x,z=t.oz+e.z-p.z;
      const finish=[0x816755,0xac9f8d,0x64777e,0x868d8c,0x755345,0xb0a897,0x838981,0xabaa9e][kind];
      transform.rotation.y=-Math.atan2(e.tz,e.tx);
      function beam(a,b,y,h,depth,tint=finish,offset=0){
        a=Math.max(0,a);b=Math.min(b,e.length);
        if(b-a<.035||h<.025||mesh.count>=mesh.instanceMatrix.count)return;
        const m=(a+b)*.5,out=depth*.5+offset;
        transform.position.set(x+e.tx*m+e.nx*out,y-p.y,z+e.tz*m+e.nz*out);
        transform.scale.set(b-a,h,depth);transform.updateMatrix();mesh.setMatrixAt(mesh.count,transform.matrix);
        color.setHex(tint).multiplyScalar(.74+.32*seed);mesh.setColorAt(mesh.count++,color);
      }
      if(d<92&&e.length>4.5&&e.top-e.base>3.4&&(kind===HOUSE||kind===ROW||kind===BALCONY)){
        const m=e.length*.5,span=Math.min(2.5,e.length*.31);
        const clear=[-span,0,span].every(a=>{
          const u=e.x+(m+a)*e.tx+e.nx*1.85,v=e.z+(m+a)*e.tz+e.nz*1.85;
          return u>0&&v>0&&u<t.size&&v<t.size&&[1,3,4].includes(t.features.cell(u,v))&&!t.features.surface(u,v);
        });
        if(clear){
          const y=t.height(e.x+m*e.tx,e.z+m*e.tz)+.22;
          beam(m-span,m+span,y-.22,.48,1.68,0xab9a83);
          beam(m-.89,m+.89,y-.125,.16,.45,0x938675,1.68);
          beam(m-span,m+span,y+2.63,.14,1.8,0x615c58);
          for(const side of [-1,1]){
            const a=m+side*(span-.12);
            beam(a-.064,a+.064,y+1.3,2.6,.13,0x514e49,1.4);
            beam(a-.039,a+.039,y+.9,.08,1.5,0x4a4846);
          }
        }
      }
      const low=Math.max(0,Math.floor((p.y-e.base-75)/floor)),high=Math.min(Math.floor((e.top-e.base)/floor),Math.ceil((p.y-e.base+100)/floor));
      const start=Math.max(0,along-95),stop=Math.min(e.length,along+95);
      const coord=e.x*e.tx+e.z*e.tz;
      const first=Math.ceil((coord+start)/bay)*bay-coord;
      if(kind===STONE||kind===GLASS||kind===LOFT||kind===SHED){
        const w=kind===GLASS?.072:kind===SHED?.19:kind===LOFT?.33:.40;
        const y0=e.base+low*floor,y1=Math.min(e.top,e.base+(high+1)*floor);
        for(let a=first;a<=stop;a+=bay)beam(a-w/2,a+w/2,(y0+y1)*.5,y1-y0,kind===STONE?.29:kind===GLASS?.12:.20);
      }
      for(let story=low;story<=high;story++){
        const y=e.base+story*floor;
        if(y+.28>=e.top)break;
        if(kind===RIBBON||kind===GLASS||kind===STONE&&story%3===0||kind===LOFT){
          beam(0,e.length,y+.14,kind===RIBBON?.47:kind===GLASS?.075:.18,kind===RIBBON?.45:.19);
        }
        if(d<85&&!([GLASS,SHED,RIBBON].includes(kind))){
          for(let a=first-bay;a<stop;a+=bay){
            const mid=a+bay*.5;
            if(kind===BALCONY&&story>0&&((Math.floor((coord+a)/bay)+Math.floor(seed*17))%3!==0)){
              beam(mid-bay*.40,mid+bay*.40,y+.13,.19,.84);
              beam(mid-bay*.40,mid+bay*.40,y+.97,.045,.043,0x586064,.79);
              for(const side of [-1,0,1])beam(mid+side*bay*.37-.024,mid+side*bay*.37+.024,y+.55,.82,.045,0x55595b,.78);
            }else {
              const low=story===0&&kind===LOFT?.11:.19,high=.83;
              const jamb=kind===STONE?.38:kind===LOFT?.39:kind===HOUSE?.29:.34;
              beam(mid-bay*jamb,mid+bay*jamb,y+floor*low,.13,.22);
              beam(mid-bay*jamb,mid+bay*jamb,y+floor*high,.14,.19);
              for(const side of [-1,1]){
                const post=mid+side*bay*jamb;
                beam(post-.042,post+.042,y+floor*(high+low)*.5,floor*(high-low),.14,finish);
              }
              if(kind===HOUSE&&story===0&&Math.abs(mid-e.length*.5)<bay*.6)
                beam(mid-.93,mid+.93,y+2.68,.12,.82,0x665948);
            }
          }
        }
      }
      if(kind===STONE||kind===ROW||kind===LOFT)beam(0,e.length,e.top-.19,.29,.34);
    }
    mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
  }
  return {update,dispose(){mesh.dispose();mesh.geometry.dispose();material.dispose();root.removeFromParent();}};
}

