"""Native streaming for the original Project PLATEAU Japan regions."""

from functools import lru_cache
import gzip
import json
import math

import numpy as np
from shapely import constrained_delaunay_triangles
from shapely.geometry import Polygon

from engine.mesh import Material, part
from engine.paths import ASSETS, ROOT
from engine.physics_bvh import SurfaceBVH
from world.data_streamer import DataStreamer
from world.mesher_cities import Chunk, road_material, terrain_material
from world.traffic import create_lanes

REGIONS = tuple(json.loads((ROOT/"tools"/"japan-regions.json").read_text(encoding="utf-8")))
PALETTE = np.array([[.32,.42,.25],[.47,.55,.36],[.43,.51,.36],[.43,.42,.38],
                    [.33,.48,.27],[.46,.46,.41],[.70,.61,.43]],dtype=np.float32)


def archive(path):
    return json.loads(gzip.decompress(path.read_bytes()))


@lru_cache(maxsize=2)
def open_region(region):
    source = ASSETS/region
    meta = archive(source/"map.json.gz")
    raster = np.frombuffer(gzip.decompress((source/"surface.bin.gz").read_bytes()),dtype=np.uint8)
    raster = raster.reshape(meta["depth"]//meta["resolution"],meta["width"]//meta["resolution"])
    heights = np.array(meta["heights"],dtype=np.float64).reshape(meta["hs"],meta["hs"])
    center = heights[1:-1,1:-1]
    neighbors = np.stack((heights[:-2,1:-1],heights[2:,1:-1],heights[1:-1,:-2],heights[1:-1,2:]))
    low,high = neighbors.min(axis=0),neighbors.max(axis=0)
    cutoff = max(1.45,meta["heightStep"]*.16)
    narrow = high-low <= cutoff*1.6
    center[:] = np.where(narrow & (center>high+cutoff),high+cutoff*.65,
                         np.where(narrow & (center<low-cutoff),low-cutoff*.65,center))

    size = meta["tileSize"]
    index = {}
    routes = {}
    nodes = np.asarray(meta["traffic"]["points"],dtype=np.float64)
    for start, end, level, width, speed, *_ in meta["traffic"]["edges"]:
        a,b = nodes[start],nodes[end]
        distance = np.linalg.norm(b-a)
        if distance < .5:
            continue
        path = np.linspace(a,b,math.ceil(distance/8)+1)
        route_key = tuple(np.floor((a+b)*.5/size).astype(int))
        if distance>=38:
            routes.setdefault(route_key,[]).append((path,float(width),float(speed)))
        for a,b in zip(path,path[1:]):
            key = tuple(np.floor((a+b)*.5/size).astype(int))
            index.setdefault(key,[]).append((a,b,level,width,speed))
    return meta,raster,heights,index,routes,{(t["x"],t["z"]):t for t in meta["tiles"]}


class JapanStreamer(DataStreamer):
    def __init__(self, projection, region):
        super().__init__(projection,(),radius=2)
        self.region = region
        self.meta,self.raster,self.heights,self.roads,self.routes,self.tiles = open_region(region)
        self.size = self.meta["tileSize"]
        spawn = self.meta["spawns"][0]
        self.spawn = (spawn["x"],spawn["z"],spawn["heading"])

    def tile_at(self, x, z):
        return math.floor(x/self.size),math.floor(z/self.size)

    def height(self, x, z):
        m = self.meta
        u = np.clip((x-m["minX"])/m["heightStep"],0,m["hs"]-1.00001)
        v = np.clip((z-m["minZ"])/m["heightStep"],0,m["hs"]-1.00001)
        i,j = np.asarray(u,dtype=int),np.asarray(v,dtype=int)
        a,b = u-i,v-j
        h = self.heights
        return (1-b)*((1-a)*h[j,i]+a*h[j,i+1])+b*((1-a)*h[j+1,i]+a*h[j+1,i+1])

    def _load(self, key):
        size = self.size
        ox,oz = (value*size for value in key)
        origin = np.array([ox,0,oz],dtype=np.float64)
        m = self.meta
        xs,zs = (np.linspace(v,v+size,41) for v in (ox,oz))
        x,z = np.meshgrid(xs,zs)
        points = np.column_stack((x.ravel(),self.height(x,z).ravel(),z.ravel()))
        col = np.clip(((x-m["minX"])/m["resolution"]).astype(int),0,self.raster.shape[1]-1)
        row = np.clip(((z-m["minZ"])/m["resolution"]).astype(int),0,self.raster.shape[0]-1)
        colors = PALETTE[np.minimum(self.raster[row,col].ravel(),len(PALETTE)-1)]
        corners = np.arange(41*41).reshape(41,41)[:-1,:-1].ravel()
        faces = np.column_stack((corners,corners+41,corners+1,corners+1,corners+41,corners+42)).reshape(-1,3)
        output = [part(points-origin,faces,terrain_material(),colors=colors,name="terrain")]
        triangles = [points[faces]]
        kinds = [np.full(len(faces),1)]
        batches = {}

        def quad(style,a,b,c,d):
            batches.setdefault(style,[]).extend((a,b,c,a,c,d))

        for a,b,level,width,speed in self.roads.get(key,[]):
            delta = b-a
            length = np.linalg.norm(delta)
            axis = delta/length
            lateral = axis[[1,0]] * (1,-1)
            side = lateral*min(18,max(2.8,width*.5))
            def datum(p):
                return float(self.height(*p))
            def point(p, lift=.06):
                return (p[0],datum(p)+lift,p[1])
            corners = (point(a-side),point(b-side),point(b+side),point(a+side))
            quad("asphalt",*corners)
            triangles.append(np.asarray(corners)[[[0,1,2],[0,2,3]]])
            kinds.append(np.array([2,2]))
            if width>=8 and int((a[0]+a[1])*1.2)%3 != 0:
                end=a+delta*.68
                side=lateral*.075
                quad("markings",point(a-side,.10),point(end-side,.10),point(end+side,.10),point(a+side,.10))

        building_file = ASSETS/self.region/f"b{key[0]}_{key[1]}.json.gz"
        walls = []
        if building_file.exists():
            buildings = archive(building_file)
            for height,outline,*_ in buildings:
                polygon = Polygon(outline)
                if not polygon.is_valid:
                    polygon = polygon.buffer(0)
                if polygon.geom_type!="Polygon" or polygon.area<3:
                    continue
                ring = list(polygon.exterior.coords)
                top = max(self.height(*a) for a in ring) + max(2.7,height)
                style = "wall"+str(int(abs(ring[0][0]*.45+ring[0][1]*.69))%3)
                for a,b in zip(ring,ring[1:]):
                    if math.dist(a,b)<.15:
                        continue
                    ay,by = self.height(*a)-.25,self.height(*b)-.25
                    quad(style,(a[0],ay,a[1]),(b[0],by,b[1]),(b[0],top,b[1]),(a[0],top,a[1]))
                    walls.append((*a,*b))
                roof = batches.setdefault("roof",[])
                for face in constrained_delaunay_triangles(polygon).geoms:
                    roof.extend((a,top,b) for a,b in list(face.exterior.coords)[2::-1])
        materials = {"asphalt":road_material(),"markings":Material((.82,.80,.72,1.)),
                     "wall0":Material((.48,.46,.41,1.)),"wall1":Material((.57,.59,.58,1.)),
                     "wall2":Material((.39,.37,.35,1.)),"roof":Material((.29,.31,.33,1.))}
        for style,data in batches.items():
            if data:
                output.append(part(np.asarray(data)-origin,np.arange(len(data)),materials[style],name=style))
        lanes = [(path-origin[[0,2]],width,speed,False,False,tuple(self.height(path[:,0],path[:,1])))
                 for path,width,speed in self.routes.get(key,[])]
        traffic,_ = create_lanes(lanes,lambda x,z:self.height(x+ox,z+oz),origin,left=True)
        return Chunk(origin,output,SurfaceBVH(np.concatenate(triangles),np.concatenate(kinds)),
                     walls,size,traffic,[])
