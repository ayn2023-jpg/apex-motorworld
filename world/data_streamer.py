"""Native terrain streaming with CPU-only workers and disk-backed source tiles."""

from engine.background import terrain_workers
from dataclasses import dataclass
import gzip
from io import BytesIO
import math

import mapbox_vector_tile
import numpy as np
from PIL import Image

from engine.paths import CITY_CACHE,ROOT
import world_tiles

world_tiles.CACHE=CITY_CACHE
N=2**14
EARTH=40_075_016.6856
LOCATIONS=(
    ("New York City · Manhattan",40.7545,-73.9859,"KJFK"),
    ("Minneapolis–St. Paul · KMSP",44.8820,-93.2218,"KMSP"),
    ("Cottage Grove / Woodbury",44.8277,-92.9461,"KMSP"),
    ("Miami International · KMIA",25.7959,-80.2870,"KMIA"),
    ("Miami Beach",25.7907,-80.1301,"KMIA"),
    ("Los Angeles · KLAX",33.9416,-118.4085,"KLAX"),
    ("New York · KJFK",40.6413,-73.7781,"KJFK"),
)


def to_mercator(lat,lon):
    latitude=math.radians(max(-85.05112878,min(85.05112878,lat)))
    return (lon+180)/360,(1-math.asinh(math.tan(latitude))/math.pi)/2


@dataclass(frozen=True)
class Projection:
    lat: float
    lon: float

    @property
    def scale(self):
        return EARTH*math.cos(math.radians(self.lat))

    def local(self,lat,lon):
        u,v=to_mercator(lat,lon)
        return self.to_local(u,v)

    def to_local(self,u,v):
        a,b=to_mercator(self.lat,self.lon)
        return (u-a)*self.scale,(v-b)*self.scale

    def gps(self,x,z):
        u,v=to_mercator(self.lat,self.lon)
        return math.degrees(math.atan(math.sinh(math.pi*(1-2*(v+z/self.scale))))),(u+x/self.scale)*360-180

    def tile(self,x,z):
        lat,lon=self.gps(x,z)
        u,v=to_mercator(lat,lon)
        return math.floor(u*N),math.floor(v*N)


class FloatingOrigin:
    def __init__(self):
        self.offset=np.zeros(3,dtype=np.float64)

    def update(self,position):
        if np.linalg.norm(np.asarray(position,dtype=np.float64)-self.offset)>500.:
            self.offset=np.asarray(position,dtype=np.float64).copy()
            self.offset[1]=0.
        return self.offset


PACKS=ROOT/"dist"/"demo_tiles"


def source_tile(kind,x,y):
    for pack in ("world","minneapolis","miami","nyc"):
        path=world_tiles.tile_path(PACKS/pack,kind,14,x,y)
        if path.is_file():
            return path
    return world_tiles.tile(kind,14,x,y)


def tile_payload(x,y):
    elevation=source_tile("elevation",x,y)
    pixels=np.asarray(Image.open(elevation).convert("RGB"),dtype=np.float32)
    dem=pixels[:,:,0]*256+pixels[:,:,1]+pixels[:,:,2]/256-32768
    try:
        vector=source_tile("vector",x,y).read_bytes()
        if vector.startswith(b"\x1f\x8b"):
            vector=gzip.decompress(vector)
        layers=mapbox_vector_tile.decode(vector,default_options={"y_coord_down":True})
    except (OSError,ValueError):
        layers={}
    return dem,layers


class DataStreamer:
    def __init__(self, projection, airports, radius=1):
        self.projection=projection
        self.airports=airports
        self.radius=radius
        self.wanted=set()
        self.jobs={}
        self.loaded={}
        self.errors={}

    def tile_at(self,x,z):
        return self.projection.tile(x,z)

    def update(self,x,z,prefetch=True):
        center=self.tile_at(x,z)
        wanted={(center[0]+i,center[1]+j) for i in range(-self.radius,self.radius+1)
                for j in range(-self.radius,self.radius+1)}
        self.wanted=wanted
        self.errors={key:error for key,error in self.errors.items() if key in wanted}
        removed=[]
        for key in tuple(self.loaded):
            if key not in wanted:
                removed.append(key)
                del self.loaded[key]
        for key,job in tuple(self.jobs.items()):
            if key not in wanted and job.cancel():
                del self.jobs[key]
        requested=wanted if prefetch else {center}
        for key in sorted(requested,key=lambda key:abs(key[0]-center[0])+abs(key[1]-center[1])):
            if len(self.jobs)>=5:
                break
            if key not in self.jobs and key not in self.loaded and key not in self.errors:
                self.jobs[key]=terrain_workers.submit(self._load,key)
        return removed

    def _load(self,key):
        from world.mesher_cities import make_chunk
        dem,layers=tile_payload(*key)
        return make_chunk(self.projection,key,dem,layers,self.airports)

    def poll(self,limit=None):
        delivered=0
        for key,job in tuple(self.jobs.items()):
            if job.done():
                del self.jobs[key]
                if key not in self.wanted:
                    continue
                try:
                    chunk=job.result()
                except Exception as exc:
                    self.errors[key]=str(exc)
                    continue
                self.loaded[key]=chunk
                yield key,chunk
                delivered+=1
                if limit is not None and delivered>=limit:
                    break

    def patch(self,x,z,radius=18):
        triangles=[]
        walls=[]
        for chunk in self.loaded.values():
            dx,dz=x-chunk.origin[0],z-chunk.origin[2]
            if dx<-radius or dz<-radius or dx>chunk.size+radius or dz>chunk.size+radius:
                continue
            triangles.extend(chunk.surface.patch(x,z,radius))
            walls.extend(wall for wall in chunk.walls
                         if min(wall[0],wall[2])-radius<=x<=max(wall[0],wall[2])+radius
                         and min(wall[1],wall[3])-radius<=z<=max(wall[1],wall[3])+radius)
        return triangles,walls

    def close(self):
        for job in self.jobs.values():
            job.cancel()
        self.jobs.clear()
