"""Vectorized triangle queries for ground and vertically separated driving decks."""

from dataclasses import dataclass

import numpy as np


@dataclass
class Cell:
    lo: np.ndarray
    hi: np.ndarray
    ids: np.ndarray | None
    children: tuple = ()


class SurfaceBVH:
    def __init__(self, triangles, kinds):
        self.triangles = np.asarray(triangles,dtype=np.float64).reshape(-1,3,3)
        self.kinds = np.asarray(kinds,dtype=np.int16)
        self.lo = self.triangles[:,:,[0,2]].min(1)
        self.hi = self.triangles[:,:,[0,2]].max(1)
        self.center = (self.lo+self.hi)*.5
        self.root = self._build(np.arange(len(self.triangles))) if len(self.triangles) else None

    def _build(self, ids):
        low, high = self.lo[ids].min(0), self.hi[ids].max(0)
        if len(ids) <= 12:
            return Cell(low,high,ids)
        axis = np.argmax(high-low)
        n = len(ids)//2
        order = ids[np.argpartition(self.center[ids,axis],n)]
        return Cell(low,high,None,(self._build(order[:n]),self._build(order[n:])))

    def candidates(self,x,z,radius=0):
        stack = [self.root] if self.root else []
        hits = []
        while stack:
            node = stack.pop()
            if node.lo[0] > x+radius or node.hi[0] < x-radius or node.lo[1] > z+radius or node.hi[1] < z-radius:
                continue
            if node.ids is None:
                stack.extend(node.children)
            else:
                hits.extend(node.ids)
        if not hits:
            return np.zeros((0,),dtype=np.int32)
        ids = np.asarray(hits,dtype=np.int32)
        a,b = self.lo[ids],self.hi[ids]
        return ids[(a[:,0]<=x+radius)&(a[:,1]<=z+radius)&(b[:,0]>=x-radius)&(b[:,1]>=z-radius)]

    def patch(self,x,z,radius=18):
        ids = self.candidates(x,z,radius)
        if not len(ids):
            return []
        return np.column_stack((self.triangles[ids].reshape(-1,9),self.kinds[ids])).tolist()

    def raycast(self,x,z,altitude=None):
        ids=self.candidates(x,z)
        if not len(ids):
            return None
        a,b,c=np.moveaxis(self.triangles[ids],1,0)
        u,v=b-a,c-a
        determinant=u[:,0]*v[:,2]-u[:,2]*v[:,0]
        denom=np.where(abs(determinant)>1e-10,determinant,1)
        s=((x-a[:,0])*v[:,2]-(z-a[:,2])*v[:,0])/denom
        t=(u[:,0]*(z-a[:,2])-u[:,2]*(x-a[:,0]))/denom
        y=a[:,1]+s*u[:,1]+t*v[:,1]
        valid=(abs(determinant)>1e-10)&(s>=-1e-6)&(t>=-1e-6)&(s+t<=1.000001)
        if altitude is not None:
            valid &= y <= altitude+1.8
        if not valid.any():
            return None
        pick=int(np.argmax(np.where(valid,y,-np.inf)))
        n=np.cross(u[pick],v[pick])
        n*=1 if n[1]>=0 else -1
        n/=max(1e-9,np.linalg.norm(n))
        return float(y[pick]), n, int(self.kinds[ids[pick]])
