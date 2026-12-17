"""Terrain cover and roadside vegetation generated from mapped polygons."""

import math

import numpy as np
from shapely import contains_xy, points
from shapely.geometry import LineString
from shapely.strtree import STRtree


def tree_meshes(tile, size, latitude, land, buildings, roads, height, triangle):
    if not land:
        return
    rng = np.random.default_rng((tile[0]+1)*65537+tile[1])
    candidates = rng.uniform(0,size,(980,2))
    cover = np.zeros(len(candidates),dtype=bool)
    for polygon in land:
        cover |= contains_xy(polygon,candidates[:,0],candidates[:,1])
    candidates = candidates[cover]
    if not len(candidates):
        return
    exclude = [p.buffer(2.) for p in buildings]
    exclude.extend(LineString(path).buffer(width*.5+2.6) for path,width,*_ in roads)
    if exclude:
        blocked = STRtree(exclude).query(points(candidates),predicate="intersects")[0]
        candidates = candidates[~np.isin(np.arange(len(candidates)),blocked)]
    for x,z in candidates[:260]:
        y = height(x,z)
        chance = rng.random()
        if latitude < 29. and chance < .44:
            tree_type = "palm"
        elif chance < .25:
            tree_type = "pine"
        else:
            tree_type = "broadleaf"
        h = rng.uniform(5,12)
        tint = (.062+rng.uniform(0,.025),.19+rng.uniform(0,.1),.066)
        base = (x,y,z)
        for nx,nz in ((1,0),(0,1)):
            side = (nx*.13,0,nz*.13)
            a = (base[0]-side[0],base[1],base[2]-side[2])
            b = (base[0]+side[0],base[1],base[2]+side[2])
            c = (b[0],y+h*.78,b[2])
            d = (a[0],y+h*.78,a[2])
            triangle("trunks",(a,b,c,a,c,d),(.23,.15,.084))
        if tree_type == "palm":
            crown = np.array((x,y+h*.82,z))
            for i in range(7):
                a = math.tau*i/7
                direction = np.array((math.cos(a),0,math.sin(a)))
                cross = np.array((direction[2],0,-direction[0])) * h*.08
                middle = crown+direction*h*.16+(0,h*.115,0)
                end = crown+direction*h*.32+(0,-h*.04,0)
                triangle("foliage",(crown,middle-cross,end,crown,end,middle+cross),tint)
            continue
        count = 3 if tree_type=="pine" else 2
        for j in range(count):
            radius = h*(.24-.043*j)
            cy = y+h*(.40+j*.17)
            apex = (x,cy+h*(.36 if tree_type=="pine" else .28),z)
            for i in range(7):
                a,b=(math.tau*k/7 for k in (i,i+1))
                p = (x+math.cos(a)*radius,cy,z+math.sin(a)*radius)
                q = (x+math.cos(b)*radius,cy,z+math.sin(b)*radius)
                triangle("foliage",(p,apex,q),tint)
                if tree_type=="broadleaf":
                    triangle("foliage",(p,q,(x,cy-.13*h,z)),tint)
