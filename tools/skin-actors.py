"""Convert extracted actor data into indexed, textured GLB skins with NumPy, SciPy and Pillow."""
from pathlib import Path
from PIL import Image
import io,json,struct,sys
import numpy as np
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components,dijkstra

def surface(v,tri,cut):
 # Smooth along the mesh, so adjacent fingers, fabric folds and legs can separate.
 points,inv=np.unique(v.round(5),axis=0,return_inverse=True)
 t=inv[tri];a,b=t.ravel(),t[:,[1,2,0]].ravel()
 ok=(points[a,1]<cut)&(points[b,1]<cut)
 g=coo_matrix((np.ones(ok.sum(),dtype='f'),(a[ok],b[ok])),shape=(len(points),)*2).tocsr()
 g=g+g.T
 _,labels=connected_components(g,directed=False)
 g=diags(1/np.maximum(1,g.sum(axis=1).A1))@g
 def diffuse(seed,steps):
  s=np.bincount(inv,weights=seed)/np.bincount(inv)
  for _ in range(steps):s=.1*s+.9*(g@s)
  return s[inv]
 def partition():
  x,y,z=points.T
  graph=g.tocoo()
  graph.data=np.linalg.norm(points[graph.row]-points[graph.col],axis=1)
  graph=graph.tocsr()
  def distance(mask):return dijkstra(graph,indices=np.flatnonzero(mask),min_only=True)
  arm=distance((abs(x)>.132)&(y>.396)&(y<.706))
  jacket=distance((abs(x)<.076)|(y<.386))
  return np.where(np.isfinite(arm),np.minimum(1,jacket)-np.minimum(1,arm),-.1)[inv]
 return labels[inv],diffuse,partition

# Hip, knee, ankle and shoulder, elbow, wrist landmarks in normalized bind space.
profiles={
 'Boy2':('beau',(.038,.525,.0),(.041,.277,.014),(.043,.057,0),(.091,.8,-.005),(.207,.74,-.006),(.314,.678,.02),.923),
 'WhiteWeddingDressGirl':('belle',(.037,.535,.0),(.026,.284,.008),(.024,.07,0),(.093,.794,.01),(.202,.769,0),(.302,.742,.02),.917),
 'Woman_01':('juno',(.055,.514,-.005),(.054,.267,-.005),(.057,.065,-.029),(.105,.764,-.018),(.239,.731,-.026),(.344,.719,-.02),.89),
 'SuperPoweredGoldenWarrior':('golden',(.062,.436,.005),(.079,.244,.014),(.102,.055,-.015),(.124,.694,0),(.243,.671,-.01),(.348,.666,.017),.793),
 'men1':('miles',(.061,.5,0),(.069,.267,.005),(.085,.052,-.02),(.114,.794,.002),(.135,.648,0),(.143,.497,.021),.918),
 'Freya':('freya',(.056,.531,-.016),(.069,.295,-.009),(.088,.057,-.029),(.096,.804,-.024),(.18,.692,-.028),(.284,.594,.013),.929)
}
def smooth(x,a,b):
 t=np.clip((x-a)/(b-a),0,1)
 return t*t*(3-2*t)

def skin(name,source,v,part):
 x,y,z=v.T; u=abs(x)
 w=np.zeros((len(y),len(joints)),np.float32)
 def add(key,value):w[:,idx[key]]+=value
 def pair(key,value):
  add(key+'L',value*(x>=0));add(key+'R',value*(x<0))
 if name=='Freya':
  # Collapse the Unity deform rig onto the game skeleton, retaining painted weights.
  groups=source['gn'];ids,groups_i,val=source['gs'].T
  def remap(g):
   s='L' if '.L' in g else 'R'
   for prefix,key in [('thigh','UpperLeg'),('shin','LowerLeg'),('foot','Foot'),('toe','Foot'),('upper_arm','Arm'),('forearm','Elbow'),('shoulder','Chest')]:
    if g.startswith('DEF-'+prefix):return key+s if key!='Chest' else key
   if any(k in g for k in ('thumb','palm','hand','f_')):return 'Hand'+s
   return {'DEF-spine':'Hips','DEF-spine.001':'Spine','DEF-spine.002':'Chest','DEF-spine.003':'Chest','DEF-spine.004':'Neck','DEF-spine.005':'Neck'}.get(g,'Head')
  np.add.at(w,(ids.astype(int),np.array([idx[remap(g)] for g in groups])[groups_i.astype(int)]),val)
  if part=='Hair':
   w[:]=0;add('Head',1)
  if part in ('Skirt','Under','Body'):
   belt=smooth(y,.37,.448)*smooth(y,.69,.614)*smooth(u,.184,.127)
   w*=1-belt[:,None]
   thigh=smooth(y,.544,.421)
   split=smooth(x,-.041,.041)
   add('UpperLegL',belt*thigh*split);add('UpperLegR',belt*thigh*(1-split))
   add('Hips',belt*(1-thigh))
 else:
  if name=='men1':
   _,spread,partition=surface(v,source['tri'],.85)
   depth=partition()
   arm=np.where(y<.591,depth>0,smooth(depth,-.009,.009))
   shoulder=smooth(y,.64,.748)
   arm=arm*(1-shoulder)+smooth(u,.068,.132)*shoulder
   arm*=smooth(y,.851,.774)
   elbow=smooth(y,el[1]+.043,el[1]-.043);hand=smooth(y,wr[1]+.019,wr[1]-.019)
  else:
   arm=smooth(u,sh[0]-.031,sh[0]+.031)*smooth(y,sh[1]-.148,sh[1]-.068)*smooth(y,sh[1]+.057,sh[1]+.02)
   elbow=smooth(u,el[0]-.035,el[0]+.035);hand=smooth(u,wr[0]-.02,wr[0]+.02)
   if name=='WhiteWeddingDressGirl':
    # Hanging sleeve ribbons must follow the upper arm even below the waist.
    labels,spread,_=surface(v,source['tri'],.735)
    sleeve=np.isin(labels,np.unique(labels[(u>.208)&(y<.65)&(y>.39)]))
    ribbon=sleeve*smooth(y,.735,.677)
    pair('Drape',ribbon)
    arm=np.maximum(arm*smooth(y,.697,.736),sleeve)*(1-ribbon)
    elbow*=smooth(y,.706,.759)
   if name=='Boy2':arm=np.maximum(arm,smooth(u,.21,.25)*smooth(y,.57,.615))
  pair('Arm',arm*(1-elbow));pair('Elbow',arm*elbow*(1-hand));pair('Hand',arm*elbow*hand)
  rest=1-w.sum(1)
  neck=sh[1]+.035
  head=rest*smooth(y,neck-.023,neck+.049)
  toHead=smooth(y,neck+.005,neck+.055)
  add('Neck',head*(1-toHead));add('Head',head*toHead)
  rest-=head
  leg=rest*smooth(y,hip[1]+.052,hip[1]-.056)
  lower=smooth(y,kn[1]+.053,kn[1]-.053)
  ankle=smooth(y,ft[1]+.027,ft[1]-.025)
  if name in ('Boy2','WhiteWeddingDressGirl'):
   if name=='Boy2':
    labels,_,_=surface(v,source['tri'],.383)
    boots=np.isin(labels,np.unique(labels[y<.075]))
    train=np.maximum(smooth(u,.068,.102),smooth(-z,.035,.065))
    train=np.where(y<.382,np.where(boots,0.,1.),train)*smooth(y,.53,.43)
   else:
    train=spread(((-z>.036)|(u>.059)),12)*smooth(y,.55,.435)
   add('Hem',leg*train)
   leg*=1-train
  seam=.005 if name in ('WhiteWeddingDressGirl','Boy2') else .021
  mix=smooth(x,-seam,seam)
  if name=='WhiteWeddingDressGirl':mix=np.where(y<.16,x>0,mix)
  for s,side in [('L',mix),('R',1-mix)]:
   add('UpperLeg'+s,leg*side*(1-lower));add('LowerLeg'+s,leg*side*lower*(1-ankle));add('Foot'+s,leg*side*lower*ankle)
  waist=smooth(y,hip[1]+.012,hip[1]+.115);chest=smooth(y,sh[1]-.17,sh[1]-.068)
  torso=np.maximum(0,1-w.sum(1))
  add('Hips',torso*(1-waist));add('Spine',torso*waist*(1-chest));add('Chest',torso*waist*chest)
 if part=='Hair':hair=smooth(y,.91,.715)
 elif name=='Freya':hair=0
 else:
  hair=np.maximum(smooth(y,eye+.027,eye+.078),smooth(-z,.007,.054)*smooth(y,eye-.07,eye+.02))
  if name=='WhiteWeddingDressGirl':hair=np.maximum(hair,smooth(-z,.045,.077)*smooth(y,.665,.766))
  hair*=w[:,idx['Head']]
 blink=smooth(abs(y-eye),.014,.004)*smooth(abs(u-.02),.017,.009)*smooth(z,.019,.04)
 if part in ('Hair','Eyebrows'):blink*=0
 if part in ('Eyes','Eyelashes'):blink[:]=1
 w*=1-np.minimum(1,hair+blink)[:,None]
 add('HairMotion',hair);add('Lids',blink)
 w[w.sum(1)<.01,0]=1
 js=np.argpartition(-w,3,axis=1)[:,:4]
 ws=np.take_along_axis(w,js,axis=1)
 ws/=ws.sum(1)[:,None]
 return js.astype('u1'),ws.astype('<f4')

def juno(v):
 # No color maps accompanied Woman_01. Paint the supplied surface in linear light.
 x,y,z=v.T;u=abs(x)
 rgb=np.zeros_like(v)
 def paint(mask,c):
  a=np.asarray(mask)[:,None];rgb[:]=rgb*(1-a)+a*(np.array(c)/255)
 paint(y>=0,[44,57,79]);paint(y<.089,[228,222,209]);paint(y<.017,[131,112,97])
 paint(y>.575,[42,113,113]);paint((y>.584)&(y<.61),[24,65,73])
 paint((y>.575)&(y<.736)&(u<.047)&(z>0),[231,222,193])
 paint(((y>.786)&(u<.049))|(y>.823)|(u>.345)|((y>.546)&(y<.576)),[183,117,85])
 paint((y>.816)&((y>.934-2*x*x)|(z<-.003)|(u>.045)),[41,27,26])
 face=z>.033
 paint(face&(((y-.891)/.0036)**2+((u-.019)/.011)**2<1),[229,219,200])
 paint(face&(((y-.891)/.0037)**2+((u-.019)/.0037)**2<1),[49,32,23])
 paint(face&(abs(y-.901+u*.075)<.0014)&(abs(u-.02)<.011),[53,33,28])
 paint(face&(((y-.858)/.0034)**2+(x/.014)**2<1),[132,59,52])
 return np.round(255*np.clip(rgb,0,1)**2.2).astype('u1')

def blob(data):
 offset=len(buf);buf.extend(data);buf.extend(bytes(-len(buf)%4))
 doc['bufferViews'].append(dict(buffer=0,byteOffset=offset,byteLength=len(data)))
 return len(doc['bufferViews'])-1
def acc(a,typ,normalized=False):
 info=dict(bufferView=blob(a.tobytes()),count=len(a),componentType={'B':5121,'I':5125,'L':5125,'f':5126}[a.dtype.char],type=typ)
 if normalized:info['normalized']=True
 if typ=='VEC3' and a.dtype.char=='f':info.update(min=a.min(0).tolist(),max=a.max(0).tolist())
 doc['accessors'].append(info)
 return len(doc['accessors'])-1
def tex(im,alpha=False):
 stream=io.BytesIO()
 if alpha:im.save(stream,'PNG')
 else:im.convert('RGB').save(stream,'JPEG',quality=94)
 doc['images'].append(dict(bufferView=blob(stream.getvalue()),mimeType='image/png' if alpha else 'image/jpeg'))
 i=len(doc['textures']);doc['textures'].append(dict(source=i));return dict(index=i)
def material(part):
 pbr=dict(roughnessFactor=.73,metallicFactor=0)
 mat=dict(name=part,pbrMetallicRoughness=pbr,doubleSided=True)
 if name=='Freya':
  im=Image.open(next(folder.glob(part+'*BaseColor*'))).convert('RGBA')
  alpha=part in ('Cap','Hair','Eyelashes','Eyebrows')
  if part in ('Cap','Hair'):im.putalpha(Image.open(folder/(part+'-Alpha.png')).convert('L'))
  if alpha:mat.update(alphaMode='MASK',alphaCutoff=.36)
  pbr['baseColorTexture']=tex(im,alpha)
  if part=='Body':mat['normalTexture']={**tex(Image.open(next(folder.glob('Body*Normal*')))), 'scale':.47}
 elif name!='Woman_01':
  men=name=='men1'
  base=folder/'Image_0' if men else next(folder.glob('*basecolor*'))
  pbr['baseColorTexture']=tex(Image.open(base))
  normal=folder/'Image_2' if men else next(folder.glob('*normal*'),None)
  if normal:mat['normalTexture']={**tex(Image.open(normal)),'scale':.62}
  if men:pbr.update(metallicRoughnessTexture=tex(Image.open(folder/'Image_1')),roughnessFactor=1,metallicFactor=.65)
  elif normal:
   r=Image.open(next(folder.glob('*roughness*'))).convert('L')
   m=Image.open(next(folder.glob('*metallic*'))).convert('L')
   pbr.update(metallicRoughnessTexture=tex(Image.merge('RGB',(r,r,m))),metallicFactor=.72,roughnessFactor=1)
 doc['materials'].append(mat)
 return len(doc['materials'])-1

for name,(file,hip,kn,ft,sh,el,wr,eye) in profiles.items():
 if sys.argv[1:] and file not in sys.argv[1:]:continue
 folder=Path('build/actors')/name
 doc={key:[] for key in ['accessors','bufferViews','nodes','meshes','materials','textures','images']}
 buf=bytearray();nodes=doc['nodes'];idx={};joints=[]
 def joint(key,parent,p):
  point=np.array(p);i=len(joints);idx[key]=i
  delta=point
  if parent:
   pi=idx[parent];delta=point-joints[pi];nodes[pi].setdefault('children',[]).append(i)
  joints.append(point);nodes.append(dict(name=key,translation=delta.tolist()))
 joint('Hips',None,[0,hip[1],hip[2]])
 joint('Spine','Hips',[0,hip[1]+.061,0])
 joint('Chest','Spine',[0,sh[1]-.106,0])
 joint('Neck','Chest',[0,sh[1]+.03,0])
 joint('Head','Neck',[0,sh[1]+.064,0])
 joint('Lids','Head',[0,eye-.002,0])
 joint('HairMotion','Head',[0,eye+.022,0])
 joint('Hem','Hips',[0,hip[1],0])
 for side,d in [('L',1),('R',-1)]:
  for names,points,parent in [(('Arm','Elbow','Hand'),(sh,el,wr),'Chest'),(('UpperLeg','LowerLeg','Foot'),(hip,kn,ft),'Hips')]:
   for key,pt in zip(names,points):
    joint(key+side,parent,[pt[0]*d,*pt[1:]]);parent=key+side
  if file=='belle':joint('Drape'+side,'Arm'+side,[d*.144,.775,0])
 inv=np.tile(np.eye(4,dtype='f'),(len(joints),1,1));inv[:,3,:3]=-np.array(joints)
 doc.update(asset=dict(version='2.0'),scene=0,scenes=[dict(nodes=[0,len(nodes)])],skins=[dict(skeleton=0,joints=list(range(len(nodes))),inverseBindMatrices=acc(inv,'MAT4'))])
 nodes.append(dict(mesh=0,skin=0,name=file))
 prim=[];doc['meshes'].append(dict(primitives=prim))
 for path in sorted(folder.glob('*.npz')):
  source=np.load(path);part=path.stem
  a=source['pos'];v=a[:,[0,2,1]]*[1,1,-1] if name in ('men1','Freya') else a[:,[1,2,0]]
  if name=='Freya':v/=1.72
  else:v[:,1]-=v[:,1].min();v/=v[:,1].max()
  v=v.astype('f')
  if part=='Skirt':v[:,[0,2]]*=1.085
  if part=='Top':v[:,[0,2]]*=1.035
  tri=source['tri'];uv=source['uv'];uv[:,:,1]=1-uv[:,:,1]
  js,ws=skin(name,source,v,part)
  if file=='miles':
   # Split the fused watch/coat contact. Let each boundary face move as
   # a unit with its majority joint instead of stretching across the gap.
   contact=(v[tri,1].mean(1)<.584)&(v[tri,1].mean(1)>.36)
   arm=(np.isin(js,[idx[key+s] for key in ('Elbow','Hand','Arm') for s in 'LR'])*ws).sum(1)>.5
   seam=np.flatnonzero(contact&(arm[tri].sum(1)%3!=0))
   face=tri[seam].copy()
   group=arm[face]
   lone=np.where(group!=(group.sum(1)>1)[:,None])[1]
   new=face[np.arange(len(face)),lone]
   same=face[np.arange(len(face)),(lone+1)%3]
   tri[seam,lone]=np.arange(len(new))+len(v)
   v=np.vstack((v,v[new]));js=np.vstack((js,js[same]));ws=np.vstack((ws,ws[same]))
  if file=='belle':
   # The original scan welds the insides of the two shoes together. Keep
   # the surface triangles but separate the shared vertices at the seam.
   foot=v[tri].mean(axis=1)
   split=(foot[:,1]<.117)&(abs(foot[:,0])<.049)
   for side,sign in [('L',1),('R',-1)]:
    select=split&(foot[:,0]*sign>=0)
    originals,replace=np.unique(tri[select],return_inverse=True)
    tri[select]=replace.reshape(-1,3)+len(v)
    v=np.vstack((v,v[originals]))
    assign=js[originals].copy()
    for bone in ('LowerLeg','Foot'):
     assign[np.isin(assign,[idx[bone+'R'],idx[bone+'L']])]=idx[bone+side]
    js=np.vstack((js,assign));ws=np.vstack((ws,ws[originals]))
  n=np.zeros_like(v);a,b,c=v[tri.T];cross=np.cross(b-a,c-a)
  for col in tri.T:np.add.at(n,col,cross)
  n/=np.maximum(1e-14,np.linalg.norm(n,axis=1))[:,None]
  for mi in np.unique(source['mat']):
   if part=='Eyes' and mi==1:continue
   mask=source['mat']==mi
   if part=='Body':
    centers=v[tri].mean(1)
    mask&=~((centers[:,1]>.458)&(centers[:,1]<.608)&(abs(centers[:,0])<.133))
   ids=tri[mask].ravel();coords=uv[mask].reshape(-1,2)
   # Keep seams split while sharing normals and joint weights.
   key=ids.astype('uint64')<<32
   key|=(np.round(coords[:,0]*32768).astype('uint64')&65535)<<16
   key|=np.round(coords[:,1]*32768).astype('uint64')&65535
   _,pick,indices=np.unique(key,return_index=True,return_inverse=True);ids=ids[pick]
   attrs=dict(POSITION=acc(v[ids],'VEC3'),NORMAL=acc(n[ids],'VEC3'),TEXCOORD_0=acc(coords[pick],'VEC2'),JOINTS_0=acc(js[ids],'VEC4'),WEIGHTS_0=acc(ws[ids],'VEC4'))
   if name=='Woman_01':attrs.update(COLOR_0=acc(juno(v[ids]),'VEC3',True))
   prim.append(dict(attributes=attrs,indices=acc(indices.astype('<u4').reshape(-1),'SCALAR'),material=material('Cap' if part=='Hair' and mi==1 else part)))
 doc.update(buffers=[dict(byteLength=len(buf))])
 if not doc['images']:del doc['images'],doc['textures']
 data=json.dumps(doc,separators=(',',':')).encode();data+=b' '*(-len(data)%4)
 with open('dist/assets/people/'+file+'.glb','wb') as f:
  f.write(struct.pack('<4s4I',b'glTF',2,28+len(data)+len(buf),len(data),0x4e4f534a));f.write(data);f.write(struct.pack('<I4s',len(buf),b'BIN\0'));f.write(buf)
 print(file,len(buf),flush=True)
