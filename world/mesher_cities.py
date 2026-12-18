"""Mesh terrain and mapped footprints in double-precision tile frames."""

from dataclasses import dataclass
from functools import lru_cache
import json
import math

import numpy as np
from shapely import constrained_delaunay_triangles
from shapely.geometry import box, shape

from engine.mesh import Material,part
from engine.paths import ASSETS,ROOT
from engine.physics_bvh import SurfaceBVH
from world.data_streamer import N
from world.traffic import create_lanes
from world.vegetation_signs import sign_meshes, tree_meshes


@dataclass
class Chunk:
    origin: np.ndarray
    parts: list
    surface: SurfaceBVH
    walls: list
    size: float
    lanes: list
    signals: list


def local_airports(projection):
    location=ROOT/"world"/"native-airports.json"
    if not location.exists():
        location=ROOT/"dist"/"gt-airports.json"
    data=json.loads(location.read_text(encoding="utf-8"))
    result=[]
    for code,fields in data.items():
        terminal=projection.local(*fields["terminal"])
        if math.hypot(*terminal)>170000:
            continue
        runways=[{**r,"a":projection.local(*r["a"]),"b":projection.local(*r["b"])}
                 for r in fields["runways"]]
        result.append({"code":code,"name":code,"terminal":terminal,"runways":runways,
                       "active":runways[0]["name"]})
    return result


@lru_cache(maxsize=1)
def terrain_material():
    return Material(albedo=(ASSETS/"grass-color.webp").read_bytes(),roughness=.95)


@lru_cache(maxsize=1)
def sidewalk_material():
    return Material(albedo=(ASSETS/"gt-materials"/"sidewalk-color.jpg").read_bytes(),roughness=.91)


@lru_cache(maxsize=4)
def road_material():
    photos=ASSETS/"gt-materials"
    return Material(color=(.65,.68,.70,1.),roughness=.88,
                    albedo=(photos/"asphalt-color.jpg").read_bytes(),normal=(photos/"asphalt-normal.jpg").read_bytes())


def make_chunk(projection,key,dem,layers,airports):
    ox,oz=projection.to_local(key[0]/N,key[1]/N)
    size=projection.scale/N
    origin=np.array((ox,0,oz),dtype=np.float64)
    batches={}
    triangles=[]
    kinds=[]
    walls=[]
    mapped_roads=[]
    border=box(0,0,size,size)

    def raw(x,z):
        col=max(0.,min(x/size*dem.shape[1]-.5,dem.shape[1]-1))
        row=max(0.,min(z/size*dem.shape[0]-.5,dem.shape[0]-1))
        a,b=int(col),int(row)
        c,d=min(a+1,dem.shape[1]-1),min(b+1,dem.shape[0]-1)
        u,v=col-a,row-b
        return float((1-v)*((1-u)*dem[b,a]+u*dem[b,c])+v*((1-u)*dem[d,a]+u*dem[d,c]))

    runways=[]
    for airport in airports:
        for runway in airport["runways"]:
            a=np.array(runway["a"])-[ox,oz]
            b=np.array(runway["b"])-[ox,oz]
            if np.any(np.maximum(a,b)<-120) or np.any(np.minimum(a,b)>size+120):
                continue
            delta=b-a
            length=np.linalg.norm(delta)
            if length<20:
                continue
            axis=delta/length
            half=max(6,runway["width"]*.5)
            ya=runway.get("ay",None)
            yb=runway.get("by",None)
            if ya is None:
                ya=raw(*a)
            if yb is None:
                yb=raw(*b)
            runways.append((a,length,axis,half,ya,yb,runway))

    def height(x,z):
        y=raw(x,z)
        best=0.
        for a,length,axis,half,ya,yb,_ in runways:
            dx,dz=x-a[0],z-a[1]
            along=dx*axis[0]+dz*axis[1]
            across=abs(dx*axis[1]-dz*axis[0])
            distance=math.hypot(max(0,-along,along-length),max(0,across-half))
            if distance>=50:
                continue
            t=1-distance/50
            weight=t*t*(3-2*t)
            if weight<=best:
                continue
            y=y*(1-weight)+(ya+(yb-ya)*max(0.,min(along/length,1.)))*weight
            best=weight
        return y

    def batch(key,points,color,kind=None):
        if len(points)==0:
            return
        rows=batches.setdefault(key,([],[]))
        rows[0].extend(points)
        rows[1].extend([color]*len(points))
        if kind is not None:
            triangles.extend(np.asarray(points,dtype=np.float64).reshape(-1,3,3)+origin)
            kinds.extend([kind]*(len(points)//3))

    def quad(key,a,b,c,d,color,kind=None):
        batch(key,[a,b,c,a,c,d],color,kind)

    def mesh_polygon(poly):
        if not poly.is_valid:
            poly=poly.buffer(0)
        if poly.is_empty:
            return []
        return [list(tri.exterior.coords)[:3] for tri in constrained_delaunay_triangles(poly).geoms
                if tri.area>1e-7]

    def feature_polygons(layer):
        data=layers.get(layer,{})
        extent=data.get("extent",4096)
        for feature in data.get("features",[]):
            geometry=feature.get("geometry") or {}
            if geometry.get("type") not in {"Polygon","MultiPolygon"}:
                continue
            from shapely.affinity import scale
            g=scale(shape(geometry),xfact=size/extent,yfact=size/extent,origin=(0,0))
            if not g.is_valid:
                g=g.buffer(0)
            g=g.intersection(border)
            for poly in ([g] if g.geom_type=="Polygon" else getattr(g,"geoms",[])):
                if poly.geom_type=="Polygon" and poly.area>2:
                    yield poly,feature.get("properties",{})

    res=37
    xs=np.linspace(0,size,res)
    field=np.asarray([(x,height(x,z),z) for z in xs for x in xs])
    terrain=[]
    for i in range(res-1):
        for j in range(res-1):
            a=i*res+j
            terrain.extend([a,a+res,a+1,a+1,a+res,a+res+1])
    grass_tone=(.30,.39,.26)
    batch("earth",field[terrain],grass_tone,1)

    for poly,_ in feature_polygons("water"):
        shore=list(poly.exterior.coords)
        levels=sorted(raw(x,z) for x,z in shore[::max(1,len(shore)//30)])
        y=levels[len(levels)//7]+.04
        for tri in mesh_polygon(poly):
            batch("water",[(x,y,z) for x,z in reversed(tri)],(.03,.27,.30))
    wooded = [poly for poly,props in feature_polygons("landcover")
              if props.get("class") in {"wood","forest"}]
    wooded.extend(poly for poly,props in feature_polygons("landuse")
                  if props.get("class") in {"park","cemetery"})

    def drivable_grade(x,z):
        step=size/(res-1)
        px,pz=max(0.,min(x/step,res-1.00001)),max(0.,min(z/step,res-1.00001))
        ix,iz=int(px),int(pz)
        u,v=px-ix,pz-iz
        i=iz*res+ix
        h00,h10=field[i,1],field[i+1,1]
        h01,h11=field[i+res,1],field[i+res+1,1]
        if u+v<=1:
            return h00+(h10-h00)*u+(h01-h00)*v
        return h11+(h01-h11)*(1-u)+(h10-h11)*(1-v)

    def strip(a,b,width,raise_,key,color,kind=None,y0=None,y1=None):
        dx,dz=b[0]-a[0],b[1]-a[1]
        length=math.hypot(dx,dz)
        if length<.025:
            return
        x,z=(a[0]+b[0])*.5,(a[1]+b[1])*.5
        if x<0 or z<0 or x>size or z>size:
            return
        nx,nz=dz/length*width*.5,-dx/length*width*.5
        def sample(point,s,y):
            u,v=point[0]+s*nx,point[1]+s*nz
            return (u,(drivable_grade(u,v) if y is None else y)+raise_,v)
        quad(key,sample(a,-1,y0),sample(b,-1,y1),sample(b,1,y1),sample(a,1,y0),color,kind)

    road_layer=layers.get("transportation",{})
    extent=road_layer.get("extent",4096)
    for feature in road_layer.get("features",[]):
        prop=feature.get("properties",{})
        cls=prop.get("class","")
        if cls not in {"motorway","trunk","primary","secondary","tertiary","minor","service","residential","unclassified"}:
            continue
        if prop.get("brunnel")=="tunnel":
            continue
        geo=feature["geometry"]
        for line in ([geo["coordinates"]] if geo["type"]=="LineString" else
                     geo["coordinates"] if geo["type"]=="MultiLineString" else []):
            xy=np.asarray(line,dtype=np.float64)*size/extent
            segment=np.linalg.norm(np.diff(xy,axis=0),axis=1)
            travelled=np.insert(np.cumsum(segment),0,0)
            long=float(travelled[-1])
            if long<1:
                continue
            steps=np.linspace(0,long,math.ceil(long/8)+1)
            path=np.column_stack([np.interp(steps,travelled,xy[:,i]) for i in range(2)])
            bridge=prop.get("brunnel")=="bridge"
            ends=min(88,long*.5)
            ease=np.clip(np.minimum(steps,long-steps)/max(ends,1),0,1)
            grade=min(5.45,ends*.07/1.875)
            if bridge:
                ramp=ease**3*(10-15*ease+6*ease**2)*grade
                profile=[drivable_grade(*p)+float(r) for p,r in zip(path,ramp)]
            else:
                profile=[None]*len(path)
            width=14 if cls=="motorway" else 10.3 if cls in {"trunk","primary","secondary"} else 6.55
            major=cls in {"trunk","primary","secondary"}
            speed=26.8 if cls=="motorway" else 15.6 if major else 10.7
            mapped_roads.append((path,width,speed,major,bridge,profile))
            for j,(a,b) in enumerate(zip(path,path[1:])):
                ya,yb=profile[j],profile[j+1]
                strip(a,b,width,.077,"road",(.68,.68,.68),7 if bridge else 2,ya,yb)
                if j%2==0 and cls!="service":
                    strip(a,a+(b-a)*.67,.105,.111,"stripe",(.82,.67,.33),y0=ya,
                          y1=None if ya is None else ya+(yb-ya)*.67)
                if cls in {"motorway","trunk","primary"}:
                    axis=(b-a)/np.linalg.norm(b-a)
                    edge=axis[[1,0]]*(1,-1)*(width*.5-.24)
                    for side in (-1,1):
                        strip(a+edge*side,b+edge*side,.095,.11,"stripe",(.73,.73,.68),y0=ya,y1=yb)
                if not bridge and cls in {"primary","secondary","tertiary","minor","residential"}:
                    axis=(b-a)/np.linalg.norm(b-a)
                    for side in (-1,1):
                        verge=axis[[1,0]]*(1,-1)*side*(width*.5+.65)
                        strip(a+verge,b+verge,1.38,.078,"sidewalk",(.65,.64,.60))
                if bridge:
                    axis=(b-a)/np.linalg.norm(b-a)
                    rim=axis[[1,0]]*(1,-1)*width*.49
                    for side in (-1,1):
                        aa,bb=a+rim*side,b+rim*side
                        quad("stone",(aa[0],ya-.32,aa[1]),(bb[0],yb-.32,bb[1]),
                             (bb[0],yb+.62,bb[1]),(aa[0],ya+.62,aa[1]),(.32,.34,.35))
                if bridge and j%4==0 and ya is not None and ya>height(*a)+1.8:
                    x,z=a
                    low=height(x,z)
                    if 0<x<size and 0<z<size:
                        for dx,dz,ex,ez in [(-.5,-.5,.5,-.5),(.5,-.5,.5,.5),(.5,.5,-.5,.5),(-.5,.5,-.5,-.5)]:
                            quad("stone",(x+dx,low,z+dz),(x+ex,low,z+ez),(x+ex,ya,z+ez),(x+dx,ya,z+dz),(.34,.35,.33))
    for a,length,axis,half,ya,yb,runway in runways:
        color=(.35,.35,.34) if runway.get("surface")=="CON" else (.10,.11,.12)
        for d in np.arange(0,length,14):
            end=min(length,d+14)
            strip(a+axis*d,a+axis*end,half*2,.035,"runway",color,8,ya+(yb-ya)*d/length,ya+(yb-ya)*end/length)
        for d in np.arange(54,length-50,36):
            strip(a+axis*d,a+axis*(d+20),.24,.06,"stripe",(.88,.87,.80),y0=ya+(yb-ya)*d/length,
                  y1=ya+(yb-ya)*(d+20)/length)
        normal=np.array([axis[1],-axis[0]])
        for start,sign in [(10,1),(length-10,-1)]:
            for w in np.arange(-half+2,half-2,3.6):
                d=a+axis*start+normal*w
                strip(d,d+axis*sign*25,1.30,.07,"stripe",(.90,.89,.84),
                      y0=ya+(yb-ya)*start/length,y1=ya+(yb-ya)*(start+sign*25)/length)
        for d in np.arange(4,length-2,29):
            for side in [-1,1]:
                p=a+axis*d+normal*side*(half+.28)
                if 0<p[0]<size and 0<p[1]<size:
                    y=ya+(yb-ya)*d/length+.17
                    quad("lights",(p[0]-.17,y,p[1]-.17),(p[0]-.17,y,p[1]+.17),(p[0]+.17,y,p[1]+.17),(p[0]+.17,y,p[1]-.17),
                         (.95,.73,.33) if d>length-290 else (.95,.93,.82))

    for polygon,prop in feature_polygons("aeroway"):
        if prop.get("class") not in {"apron","taxiway"}:
            continue
        for tri in mesh_polygon(polygon):
            batch("apron",[(x,height(x,z)+.015,z) for x,z in reversed(tri)],(.37,.36,.32),8)
    taxi=layers.get("aeroway",{})
    for f in taxi.get("features",[]):
        if f.get("properties",{}).get("class")!="taxiway" or f["geometry"]["type"]!="LineString":
            continue
        pts=np.asarray(f["geometry"]["coordinates"])*size/taxi.get("extent",4096)
        for a,b in zip(pts,pts[1:]):
            strip(a,b,17,.025,"taxi",(.18,.18,.16),8)
            strip(a,b,.21,.052,"stripe",(.91,.70,.16))

    seen=set()
    footprints=[]
    for poly,p in feature_polygons("building"):
        ring=list(poly.exterior.coords)
        outward=1 if poly.exterior.is_ccw else -1
        center=poly.representative_point()
        code=(round(center.x,1),round(center.y,1),round(poly.area))
        if code in seen:
            continue
        seen.add(code)
        footprints.append(poly)
        seed=int(abs(math.sin((center.x+ox)*.171+(center.y+oz)*.27)*100006))
        base=min(height(x,z) for x,z in ring)-1.2
        try:
            elevation=float(p.get("render_height") or p.get("height") or 0)
        except (ValueError,TypeError):
            elevation=0.
        if elevation<1.5:
            elevation=5.7+seed%31*.12 if poly.area<250 else 8.7+seed%37*.22
        top=height(center.x,center.y)+min(420.,elevation)
        floor=base+max(0.,float(p.get("render_min_height",0) or 0))
        tint=((.65,.62,.52),(.43,.30,.23),(.55,.43,.36),(.57,.60,.57),(.69,.65,.54),(.31,.40,.45))[seed%6]
        slope=.53 if elevation<13 and poly.area<500 and seed%6!=3 else 0.
        minx,minz,maxx,maxz=poly.bounds
        narrow_x=maxx-minx<maxz-minz
        mid=(minx+maxx)/2 if narrow_x else (minz+maxz)/2
        span=((maxx-minx) if narrow_x else (maxz-minz))/2
        def roof(x,z):
            return top+slope*max(0,span-abs((x if narrow_x else z)-mid))
        for (ax,az),(bx,bz) in zip(ring,ring[1:]):
            if math.hypot(ax-bx,az-bz)<.1 or (ax==bx and ax in {0,size}) or (az==bz and az in {0,size}):
                continue
            quad("wall",(ax,floor,az),(bx,floor,bz),(bx,roof(bx,bz),bz),(ax,roof(ax,az),az),tint)
            if floor<height(ax,az)+2.35:
                walls.append((ox+ax,oz+az,ox+bx,oz+bz))
            width=math.hypot(ax-bx,az-bz)
            if width>4.2 and elevation>3.5:
                nx,nz=outward*(bz-az)/width*.085,-outward*(bx-ax)/width*.085
                floors=min(18,max(1,int((elevation-1)/3.35)))
                for k in range(floors):
                    cy=base+3.05+k*(max(3.35,(top-base-4.)/floors))
                    if cy+1.2>top:
                        break
                    for u in np.arange(1.7,width-1.1,3.35):
                        a=(ax+(bx-ax)*(u-.58)/width+nx,az+(bz-az)*(u-.58)/width+nz)
                        b=(ax+(bx-ax)*(u+.58)/width+nx,az+(bz-az)*(u+.58)/width+nz)
                        quad("glass",(a[0],cy-.72,a[1]),(b[0],cy-.72,b[1]),
                             (b[0],cy+.80,b[1]),(a[0],cy+.80,a[1]),(.10,.22,.29))
        roofs=[poly]
        if slope:
            from shapely.ops import split
            from shapely.geometry import LineString
            ridge=LineString([(mid,minz-1),(mid,maxz+1)] if narrow_x else [(minx-1,mid),(maxx+1,mid)])
            roofs=split(poly,ridge).geoms
        for roof_poly in roofs:
            for tri in mesh_polygon(roof_poly):
                batch("roof",[(x,roof(x,z),z) for x,z in reversed(tri)],(.31,.26,.23) if slope else (.36,.36,.34))

    tree_meshes(key,size,projection.lat,wooded,footprints,mapped_roads,height,batch)
    sign_meshes(key,size,mapped_roads,drivable_grade,batch)
    lanes,fixtures=create_lanes(mapped_roads,height,origin)
    signals=[]
    for end,curb,direction,signal in fixtures:
        foot=end+curb
        y=height(*foot)
        arm=end+curb*.18
        controls=(arm+direction*.10,y+5.1)
        signals.append((np.array((controls[0][0],controls[1],controls[0][1]))+origin,direction,signal))
        quad("signal post",(foot[0]-.08,y,foot[1]-.07),(foot[0]+.08,y,foot[1]+.07),
             (foot[0]+.08,y+5.45,foot[1]+.07),(foot[0]-.08,y+5.45,foot[1]-.07),(.22,.25,.25))
        quad("signal post",(foot[0],y+5.35,foot[1]),(arm[0],y+5.35,arm[1]),
             (arm[0],y+5.48,arm[1]),(foot[0],y+5.48,foot[1]),(.27,.29,.29))
        side=direction[[1,0]]*(1,-1)*.18
        a,b=arm-side,arm+side
        quad("signal post",(a[0],y+4.78,a[1]),(b[0],y+4.78,b[1]),
             (b[0],y+5.42,b[1]),(a[0],y+5.42,a[1]),(.028,.031,.030))

    materials={
        "earth":terrain_material(),
        "road":road_material(),"water":Material(roughness=.15,metalness=.32,water=True),
        "glass":Material(roughness=.27,metalness=.46),"lights":Material(roughness=.2),
        "sidewalk":sidewalk_material(),
    }
    output=[]
    for style,(points,colors) in batches.items():
        output.append(part(points,np.arange(len(points),dtype=np.uint32),materials.get(style,Material()),colors=colors,name=style))
    return Chunk(origin,output,SurfaceBVH(triangles,kinds),walls,size,lanes,signals)
