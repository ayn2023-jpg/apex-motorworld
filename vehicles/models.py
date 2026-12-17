"""Load the original glTF and packed fleet assets without a browser renderer."""

from base64 import b64decode
from functools import lru_cache
import gzip
import json
import math
import struct

import numpy as np

from engine.math3d import quaternion,rotation,scale,translation
from engine.mesh import Material,part
from engine.paths import ASSETS,ROOT

TYPES={5120:"i1",5121:"u1",5122:"<i2",5123:"<u2",5125:"<u4",5126:"<f4"}
SIZES={"SCALAR":1,"VEC2":2,"VEC3":3,"VEC4":4}


def srgb(rgb):
    return np.where(rgb<=.04045,rgb/12.92,((rgb+.055)/1.055)**2.4)


def unpack(path):
    data=path.read_bytes()
    return gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data


def read_gltf(path):
    raw=unpack(path)
    if raw[:4]!=b"glTF":
        raise ValueError(f"Invalid GLB {path.name}")
    data_size=struct.unpack_from("<I",raw,12)[0]
    document=json.loads(raw[20:20+data_size])
    buf=memoryview(raw)[28+data_size:]

    def accessor(index):
        a=document["accessors"][index]
        view=document["bufferViews"][a["bufferView"]]
        dtype=np.dtype(TYPES[a["componentType"]])
        offset=view.get("byteOffset",0)+a.get("byteOffset",0)
        width=SIZES[a["type"]]
        stride=view.get("byteStride",dtype.itemsize*width)
        values=np.ndarray((a["count"],width),dtype,buffer=buf,offset=offset,
                          strides=(stride,dtype.itemsize))
        if a.get("normalized") and dtype.kind in "iu":
            values=np.maximum(-1.,values.astype(np.float32)/np.iinfo(dtype).max)
        return values

    textures={}

    def image(slot):
        if not slot:
            return None
        index=document["textures"][slot["index"]].get("source")
        if index is None:
            return None
        if index not in textures:
            value=document["images"][index]
            if "bufferView" in value:
                view=document["bufferViews"][value["bufferView"]]
                start=view.get("byteOffset",0)
                textures[index]=bytes(buf[start:start+view["byteLength"]])
            elif value.get("uri","").startswith("data:"):
                textures[index]=b64decode(value["uri"].partition(",")[2])
            else:
                textures[index]=None
        return textures[index]

    materials=[]
    for value in document.get("materials",[]):
        pbr=value.get("pbrMetallicRoughness",{})
        name=value.get("name","").lower()
        materials.append(Material(
            color=tuple(pbr.get("baseColorFactor",[1.,1.,1.,1.])),
            roughness=pbr.get("roughnessFactor",1.0),metalness=pbr.get("metallicFactor",1.0),
            albedo=image(pbr.get("baseColorTexture")),normal=image(value.get("normalTexture")),
            orm=image(pbr.get("metallicRoughnessTexture")),
            alpha_cutoff=value.get("alphaCutoff",.5) if value.get("alphaMode")=="MASK" else 0.,
            clearcoat=value.get("extensions",{}).get("KHR_materials_clearcoat",{}).get("clearcoatFactor",.0),
            paint=("paint" in name or "body" in name or "chassis" in name) and "carbon" not in name,
        ))
    parts=[]

    def node(idx,parent,wheel=None):
        entry=document["nodes"][idx]
        if "matrix" in entry:
            m=np.reshape(np.asarray(entry["matrix"],np.float32),(4,4)).T
        else:
            m=(translation(entry.get("translation",[0,0,0])) @
               quaternion(entry.get("rotation",[0,0,0,1])) @ scale(entry.get("scale",[1,1,1])))
        world=parent @ m
        name=entry.get("name","")
        if "wheel" in name.lower() and "spare" not in name.lower():
            wheel=(name,world[:3,3].copy())
        if "mesh" in entry:
            for p in document["meshes"][entry["mesh"]]["primitives"]:
                if p.get("mode",4)!=4:
                    continue
                a=p["attributes"]
                indexes=accessor(p["indices"]).ravel() if "indices" in p else np.arange(len(accessor(a["POSITION"])))
                mat=materials[p["material"]] if "material" in p else Material()
                parts.append(part(accessor(a["POSITION"]),indexes,mat,
                    normals=accessor(a["NORMAL"]) if "NORMAL" in a else None,
                    uv=accessor(a["TEXCOORD_0"]) if "TEXCOORD_0" in a else None,
                    colors=accessor(a["COLOR_0"])[:,:3] if "COLOR_0" in a else None,
                    transform=world,name=wheel[0] if wheel else name,pivot=wheel[1] if wheel else None))
        for child in entry.get("children",[]):
            node(child,world,wheel)

    for i in document["scenes"][document.get("scene",0)]["nodes"]:
        node(i,np.eye(4,dtype=np.float32))
    if not parts:
        raise ValueError(f"No triangle mesh in {path.name}")
    return tuple(parts)


def packed_plane(path):
    raw=unpack(path)
    count,length,factor=struct.unpack_from("<IIf",raw)
    if len(raw)!=12+count*9+length*2:
        raise ValueError(f"Incomplete fleet model {path.name}")
    xyz=np.frombuffer(raw,"<i2",count=count*3,offset=12).reshape(-1,3)*factor
    colors=srgb(np.frombuffer(raw,"u1",count=count*3,offset=12+count*6).reshape(-1,3)/255.)
    indices=np.frombuffer(raw,"<u2",count=length,offset=12+count*9)
    return (part(xyz,indices,Material(roughness=.52,metalness=.12),colors=colors),)


def packed_truck():
    raw=unpack(ROOT/"vehicles"/"baked"/"delivery-truck.bin.gz")
    size,indices=struct.unpack_from("<II",raw)
    xyz=np.frombuffer(raw,"<f4",count=size*3,offset=8).reshape(-1,3)
    normals=np.frombuffer(raw,"i1",count=size*3,offset=8+size*12).reshape(-1,3)/127.
    colors=np.frombuffer(raw,"u1",count=size*3,offset=8+size*15).reshape(-1,3)/255.
    faces=np.frombuffer(raw,"<u2",count=indices,offset=8+size*18)
    return (part(xyz,faces,Material(roughness=.62),normals=normals,colors=colors),)


def fit(parts,adjust,target):
    low,high=np.full(3,np.inf),np.full(3,-np.inf)
    for p in parts:
        transform=adjust @ p.transform
        xyz=p.vertices[:,:3] @ transform[:3,:3].T+transform[:3,3]
        low=np.minimum(low,xyz.min(0))
        high=np.maximum(high,xyz.max(0))
    ratio=target/(high[2]-low[2]) if target else 1.
    center=(high+low)/2
    center[1]=low[1]
    normalization=scale(ratio) @ translation(-center) @ adjust
    for p in parts:
        p.transform=normalization @ p.transform
        if p.pivot is not None:
            p.pivot=normalization[:3,:3] @ p.pivot+normalization[:3,3]
    return tuple((high-low)*ratio)


@lru_cache(maxsize=6)
def load_model(kind,model,length=0.):
    adjust=np.eye(4,dtype=np.float32)
    if kind=="plane":
        if model in {"classic","a320"}:
            parts=read_gltf(ASSETS/"aircraft"/("airliner.glb" if model=="classic" else "a320.glb"))
            if model=="a320":
                adjust=rotation(-math.pi/2)
        else:
            parts=packed_plane(ASSETS/"aircraft"/(model+".fleet.gz"))
    elif model=="commercial-truck":
        parts=packed_truck()
    elif model in {"commercial-bus","commercial-semi"}:
        parts=read_gltf(ROOT/"vehicles"/"baked"/("zedone.glb.gz" if model=="commercial-bus" else "daf-xf.glb.gz"))
        if model=="commercial-semi":
            adjust=rotation(math.pi)
    else:
        parts=read_gltf(ASSETS/"cars"/(model+".glb.gz"))
        if model=="c44":
            length=5.62
    dimensions=fit(parts,adjust,length if length else None)
    return parts,dimensions
