"""Run Blender with --disable-autoexec -P tools/extract-actors.py -- SOURCE_DIRECTORY."""
import bpy as b, numpy as np, zipfile, pathlib,sys
D=pathlib.Path(sys.argv[sys.argv.index('--')+1]).resolve()
files=['Boy2','WhiteWeddingDressGirl','SuperPoweredGoldenWarrior','Woman_01','men1','Freya']
def load(name):
 b.ops.wm.read_factory_settings(use_empty=True)
 if name=='Freya':b.ops.wm.open_mainfile(filepath=str(D/'Blend/Blend/Freya.blend'),use_scripts=False)
 elif name=='men1': b.ops.import_scene.gltf(filepath=str(D/'men1.glb'))
 else: b.ops.import_scene.fbx(filepath=str(D/(name+'.fbx')),use_anim=False)
out=pathlib.Path('build/actors').resolve()
out.mkdir(exist_ok=True)
for name in files:
 load(name)
 p=out/name;p.mkdir(exist_ok=True)
 for z in D.glob(name+'.*.zip'):
  with zipfile.ZipFile(z) as f:
   for item in f.namelist():
    if item.lower().endswith(('.jpeg','.jpg','.png')):(p/pathlib.Path(item).name).write_bytes(f.read(item))
 for i in b.data.images:
  if i.packed_file:
   (p/pathlib.Path(i.name).name).write_bytes(i.packed_file.data)
 for o in b.context.scene.objects:
  if o.type!='MESH' or o.name.startswith('WGT'):continue
  m=o.data
  print(name,o.name,'world',np.round(o.matrix_world,3),'colors',m.color_attributes.keys(),flush=True)
  m.calc_loop_triangles()
  def get(seq,key,n,ty=np.float32):
   ar=np.empty(len(seq)*n,dtype=ty);seq.foreach_get(key,ar);return ar.reshape(-1,n)
  pos=get(m.vertices,'co',3)@np.array(o.matrix_world)[:3,:3].T+np.array(o.matrix_world)[:3,3]
  tri=get(m.loop_triangles,'vertices',3,np.int32)
  uv=get(m.uv_layers.active.data,'uv',2)[get(m.loop_triangles,'loops',3,np.int32)]
  mat=get(m.loop_triangles,'material_index',1,np.int32).ravel()
  gs=[];gn=[]
  if name=='Freya':
   gn=list(o.vertex_groups.keys())
   gs=np.array([(v.index,g.group,g.weight) for v in m.vertices for g in v.groups if g.weight>.001])
  np.savez(p/(o.name+'.npz'),pos=pos,tri=tri,uv=uv,mat=mat,gs=gs,gn=gn)
