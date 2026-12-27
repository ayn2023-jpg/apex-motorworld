"""Append normalized skin weights to the supplied GLB, retaining its original buffers."""
from pathlib import Path
import numpy as np
import sys,json,struct
src=Path(sys.argv[1]).read_bytes()
size=struct.unpack_from('<I',src,12)[0]
g=json.loads(src[20:20+size])
buf=bytearray(src[28+size:])
v=np.ndarray((g['accessors'][0]['count'],3),dtype='<f4',buffer=buf,strides=(32,4)).copy()
height=v[:,1].max()
x,y,z=(v/height).T
u=abs(x)
def smooth(x,a,b):
 t=np.clip((x-a)/(b-a),0,1)
 return t*t*(3-2*t)
def attr(data,k,t):
 i=len(g['bufferViews'])
 g['bufferViews'].append(dict(buffer=0,byteLength=data.nbytes,byteOffset=len(buf)))
 buf.extend(data.tobytes())
 g['accessors'].append(dict(bufferView=i,type=k,componentType=t,count=len(data)))
 return len(g['accessors'])-1
bones={}
points=[]
def joint(name,base,p,weight):
 i=len(points);bones[name]=i
 points.append(np.array(p)*height)
 g['nodes'].append(dict(name=name,translation=(points[i]-(points[bones[base]] if base else 0)).tolist()))
 if base:g['nodes'][bones[base]+1].setdefault('children',[]).append(i+1)
 weights.append(np.broadcast_to(weight,len(v)))
weights=[]
arm=smooth(u,.083+.21*np.maximum(0,.758-y),.14+.21*np.maximum(0,.758-y))*smooth(y,.416,.47)*smooth(y,.845,.78)
arm=np.maximum(arm,smooth(u,.133,.178)*smooth(y,.27,.37))
elbow=smooth(y,.692,.603)
hand=smooth(y,.567,.522)
leg=(1-arm)*smooth(y,.564,.447)
body=1-leg-arm
neck=smooth(y,.803,.86)
head=smooth(y,.844,.881)
hair=smooth(y,.929,.972)
blink=smooth(abs(y-.921),.012,.003)*smooth(abs(u-.018),.017,.009)*smooth(z,.025,.042)
chest=smooth(y,.62,.754);spine=smooth(y,.51,.64)
joint('Hips',None,(0,.507,-.022),body*(1-spine))
joint('Spine','Hips',(0,.568,-.02),body*spine*(1-chest))
joint('Chest','Spine',(0,.71,-.023),body*spine*chest*(1-neck))
joint('Neck','Chest',(0,.825,-.02),body*neck*(1-head))
joint('Head','Neck',(0,.862,-.012),body*neck*head*(1-hair)*(1-blink))
joint('Lids','Head',(0,.919,.044),body*neck*head*(1-hair)*blink)
joint('HairMotion','Head',(0,.948,0),body*neck*head*hair)
joint('Hem','Hips',(0,.49,0),0)
for s,d in [('L',1),('R',-1)]:
 side=smooth(x*d,-.023,.023)
 a=arm*side;l=leg*side;knee=smooth(y,.32,.19);foot=smooth(y,.087,.043)
 joint('Arm'+s,'Chest',(.111*d,.771,-.029),a*(1-elbow))
 joint('Elbow'+s,'Arm'+s,(.195*d,.647,-.053),a*elbow*(1-hand))
 joint('Hand'+s,'Elbow'+s,(.254*d,.539,-.019),a*elbow*hand)
 joint('UpperLeg'+s,'Hips',(.061*d,.507,-.022),l*(1-knee))
 joint('LowerLeg'+s,'UpperLeg'+s,(.076*d,.26,-.014),l*knee*(1-foot))
 joint('Foot'+s,'LowerLeg'+s,(.099*d,.061,-.036),l*knee*foot)
w=np.stack(weights,axis=1)
js=np.argpartition(-w,3,axis=1)[:,:4]
ws=np.take_along_axis(w,js,axis=1)
ws/=ws.sum(1)[:,None]
g['meshes'][0]['primitives'][0]['attributes'].update(JOINTS_0=attr(js.astype('u1'),'VEC4',5121),WEIGHTS_0=attr(ws.astype('<f4'),'VEC4',5126))
inv=np.tile(np.eye(4,dtype='<f4'),(len(points),1,1))
inv[:,3,:3]=-np.array(points)
g['skins']=[dict(skeleton=1,joints=list(range(1,len(points)+1)),inverseBindMatrices=attr(inv,'MAT4',5126))]
g['nodes'][0]['skin']=0
g['scenes'][0]['nodes'].append(1)
g['buffers'][0]['byteLength']=len(buf)
data=json.dumps(g,separators=(',',':')).encode()
data+=b' '*(-len(data)%4)
Path('dist/assets/people/trevor.glb').write_bytes(struct.pack('<4s4I',b'glTF',2,28+len(data)+len(buf),len(data),0x4e4f534a)+data+struct.pack('<I4s',len(buf),b'BIN\0')+buf)
