"""Vectorized triangle queries for drivable roads, bridge decks, runways, and ground terrain."""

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
        self.triangles = np.asarray(triangles, dtype=np.float64).reshape(-1, 3, 3)
        self.kinds = np.asarray(kinds, dtype=np.int16)
        if len(self.triangles):
            self.lo = self.triangles[:, :, [0, 2]].min(1)
            self.hi = self.triangles[:, :, [0, 2]].max(1)
            self.center = (self.lo + self.hi) * .5
            self.packed = np.column_stack((self.triangles.reshape(-1, 9), self.kinds))
            self.root = self._build(np.arange(len(self.triangles)))
        else:
            self.lo = np.zeros((0, 2), dtype=np.float64)
            self.hi = np.zeros((0, 2), dtype=np.float64)
            self.center = np.zeros((0, 2), dtype=np.float64)
            self.packed = np.zeros((0, 10), dtype=np.float64)
            self.root = None
        self._cache_key = None
        self._cache_val = []

    def _build(self, ids):
        low, high = self.lo[ids].min(0), self.hi[ids].max(0)
        if len(ids) <= 16:
            return Cell(low, high, ids)
        axis = int(np.argmax(high - low))
        n = len(ids) // 2
        order = ids[np.argpartition(self.center[ids, axis], n)]
        return Cell(low, high, None, (self._build(order[:n]), self._build(order[n:])))

    def candidates(self, x, z, radius=0.0):
        stack = [self.root] if self.root else []
        hits = []
        xr0, xr1 = x - radius, x + radius
        zr0, zr1 = z - radius, z + radius
        while stack:
            node = stack.pop()
            if node.lo[0] > xr1 or node.hi[0] < xr0 or node.lo[1] > zr1 or node.hi[1] < zr0:
                continue
            if node.ids is None:
                stack.extend(node.children)
            else:
                hits.append(node.ids)
        if not hits:
            return np.zeros((0,), dtype=np.int32)
        ids = np.concatenate(hits).astype(np.int32, copy=False)
        a, b = self.lo[ids], self.hi[ids]
        return ids[(a[:, 0] <= xr1) & (a[:, 1] <= zr1) & (b[:, 0] >= xr0) & (b[:, 1] >= zr0)]

    def patch(self, x, z, radius=18.0):
        # Quantize cache query to 2m grid so 120 Hz substeps reuse cached triangle lists
        key = (round(x * 0.5), round(z * 0.5), round(radius))
        if key == self._cache_key:
            return self._cache_val
        ids = self.candidates(key[0]*2, key[1]*2, key[2]+1.5)
        res = self.packed[ids].tolist() if len(ids) else []
        self._cache_key = key
        self._cache_val = res
        return res

    def raycast(self, x, z, altitude=None):
        ids = self.candidates(x, z)
        if not len(ids):
            return None
        a, b, c = np.moveaxis(self.triangles[ids], 1, 0)
        u, v = b - a, c - a
        determinant = u[:, 0] * v[:, 2] - u[:, 2] * v[:, 0]
        denom = np.where(np.abs(determinant) > 1e-10, determinant, 1.0)
        s = ((x - a[:, 0]) * v[:, 2] - (z - a[:, 2]) * v[:, 0]) / denom
        t = (u[:, 0] * (z - a[:, 2]) - u[:, 2] * (x - a[:, 0])) / denom
        y = a[:, 1] + s * u[:, 1] + t * v[:, 1]
        valid = (np.abs(determinant) > 1e-10) & (s >= -1e-6) & (t >= -1e-6) & (s + t <= 1.000001)
        if altitude is not None:
            valid &= y <= altitude + 1.8
        if not valid.any():
            return None
        pick = int(np.argmax(np.where(valid, y, -np.inf)))
        n = np.cross(u[pick], v[pick])
        if n[1] < 0:
            n = -n
        n = n / max(1e-9, float(np.linalg.norm(n)))
        return float(y[pick]), n, int(self.kinds[ids[pick]])
