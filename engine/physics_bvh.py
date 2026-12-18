"""Zero-C++-dependency vectorized NumPy BVH triangle-mesh & wall collision solver (120 Hz)."""

from __future__ import annotations

from dataclasses import dataclass, field
import math
import numpy as np


@dataclass
class BVHNode:
    min_x: float
    min_z: float
    max_x: float
    max_z: float
    left: BVHNode | None = None
    right: BVHNode | None = None
    tri_indices: np.ndarray | None = None


@dataclass
class CollisionWorld:
    """Fast XZ-accelerated BVH over drivable surfaces + tight exterior wall segments.

    Airspace, water, trees, grass, signs, and remote players have zero colliders.
    """

    tri_verts: np.ndarray = field(default_factory=lambda: np.zeros((0, 9), dtype=np.float32))
    tri_types: np.ndarray = field(default_factory=lambda: np.zeros((0,), dtype=np.int32))
    tri_bounds: np.ndarray = field(default_factory=lambda: np.zeros((0, 4), dtype=np.float32))  # minx, minz, maxx, maxz
    walls: np.ndarray = field(default_factory=lambda: np.zeros((0, 5), dtype=np.float32))  # ax, az, bx, bz, top_y
    fallback_y: float = 0.0
    _root: BVHNode | None = None
    _grid_cell: float = 64.0
    _grid_tris: dict[tuple[int, int], np.ndarray] = field(default_factory=dict)
    _grid_walls: dict[tuple[int, int], np.ndarray] = field(default_factory=dict)

    def rebuild(
        self,
        triangles: list[tuple[float, ...]] | np.ndarray,
        walls: list[tuple[float, ...]] | np.ndarray,
        fallback_y: float = 0.0,
    ) -> None:
        self.fallback_y = float(fallback_y)
        if len(triangles):
            arr = np.asarray(triangles, dtype=np.float32)
            self.tri_verts = np.ascontiguousarray(arr[:, :9])
            self.tri_types = np.ascontiguousarray(arr[:, 9].astype(np.int32)) if arr.shape[1] > 9 else np.ones(len(arr), dtype=np.int32)
            xs = self.tri_verts[:, [0, 3, 6]]
            zs = self.tri_verts[:, [2, 5, 8]]
            self.tri_bounds = np.column_stack([xs.min(axis=1), zs.min(axis=1), xs.max(axis=1), zs.max(axis=1)])
            self._root = self._build_bvh(np.arange(len(self.tri_verts), dtype=np.int32))
            self._build_grid_tris()
        else:
            self.tri_verts = np.zeros((0, 9), dtype=np.float32)
            self.tri_types = np.zeros((0,), dtype=np.int32)
            self.tri_bounds = np.zeros((0, 4), dtype=np.float32)
            self._root = None
            self._grid_tris.clear()

        if len(walls):
            warr = np.asarray(walls, dtype=np.float32)
            if warr.shape[1] == 4:
                tops = np.full((len(warr), 1), 35.0, dtype=np.float32)
                warr = np.hstack([warr, tops])
            self.walls = np.ascontiguousarray(warr[:, :5])
            self._build_grid_walls()
        else:
            self.walls = np.zeros((0, 5), dtype=np.float32)
            self._grid_walls.clear()

    def _build_bvh(self, indices: np.ndarray, depth: int = 0) -> BVHNode:
        b = self.tri_bounds[indices]
        min_x, min_z = float(b[:, 0].min()), float(b[:, 1].min())
        max_x, max_z = float(b[:, 2].max()), float(b[:, 3].max())
        if len(indices) <= 32 or depth >= 18:
            return BVHNode(min_x, min_z, max_x, max_z, tri_indices=indices)
        cx = 0.5 * (b[:, 0] + b[:, 2])
        cz = 0.5 * (b[:, 1] + b[:, 3])
        axis_x = (max_x - min_x) >= (max_z - min_z)
        coords = cx if axis_x else cz
        med = float(np.median(coords))
        left_mask = coords <= med
        if left_mask.all() or (~left_mask).all():
            mid = len(indices) // 2
            left_idx, right_idx = indices[:mid], indices[mid:]
        else:
            left_idx, right_idx = indices[left_mask], indices[~left_mask]
        return BVHNode(
            min_x, min_z, max_x, max_z,
            left=self._build_bvh(left_idx, depth + 1),
            right=self._build_bvh(right_idx, depth + 1),
        )

    def _build_grid_tris(self) -> None:
        self._grid_tris.clear()
        buckets: dict[tuple[int, int], list[int]] = {}
        cs = self._grid_cell
        for i, (x0, z0, x1, z1) in enumerate(self.tri_bounds):
            gx0, gx1 = int(math.floor(x0 / cs)), int(math.floor(x1 / cs))
            gz0, gz1 = int(math.floor(z0 / cs)), int(math.floor(z1 / cs))
            for gx in range(gx0, gx1 + 1):
                for gz in range(gz0, gz1 + 1):
                    buckets.setdefault((gx, gz), []).append(i)
        for k, idxs in buckets.items():
            self._grid_tris[k] = np.asarray(idxs, dtype=np.int32)

    def _build_grid_walls(self) -> None:
        self._grid_walls.clear()
        buckets: dict[tuple[int, int], list[int]] = {}
        cs = self._grid_cell
        for i, (ax, az, bx, bz, _) in enumerate(self.walls):
            x0, x1 = min(ax, bx), max(ax, bx)
            z0, z1 = min(az, bz), max(az, bz)
            for gx in range(int(math.floor(x0 / cs)), int(math.floor(x1 / cs)) + 1):
                for gz in range(int(math.floor(z0 / cs)), int(math.floor(z1 / cs)) + 1):
                    buckets.setdefault((gx, gz), []).append(i)
        for k, idxs in buckets.items():
            self._grid_walls[k] = np.asarray(idxs, dtype=np.int32)

    def _query_bvh_point(self, x: float, z: float) -> np.ndarray:
        if self._root is None:
            return np.zeros((0,), dtype=np.int32)
        out: list[np.ndarray] = []
        stack = [self._root]
        while stack:
            node = stack.pop()
            if x < node.min_x - 0.05 or x > node.max_x + 0.05 or z < node.min_z - 0.05 or z > node.max_z + 0.05:
                continue
            if node.tri_indices is not None:
                out.append(node.tri_indices)
            else:
                if node.left is not None:
                    stack.append(node.left)
                if node.right is not None:
                    stack.append(node.right)
        return np.concatenate(out) if out else np.zeros((0,), dtype=np.int32)

    def raycast_surface(self, x: float, z: float, previous_y: float | None = None) -> tuple[float, int, float, float]:
        """Vectorized barycentric ground/bridge/runway query returning (y, type, slopeX, slopeZ)."""
        cand = self._query_bvh_point(x, z)
        if len(cand) == 0:
            return self.fallback_y, 1, 0.0, 0.0

        t = self.tri_verts[cand]
        ax, ay, az = t[:, 0], t[:, 1], t[:, 2]
        bx, by, bz = t[:, 3], t[:, 4], t[:, 5]
        cx, cy, cz = t[:, 6], t[:, 7], t[:, 8]

        ux, uz = bx - ax, bz - az
        vx, vz = cx - ax, cz - az
        denom = ux * vz - uz * vx
        valid = np.abs(denom) > 1e-8
        if not valid.any():
            return self.fallback_y, 1, 0.0, 0.0

        safe_d = np.where(valid, denom, 1.0)
        a = ((x - ax) * vz - (z - az) * vx) / safe_d
        b = (ux * (z - az) - uz * (x - ax)) / safe_d
        hit = valid & (a >= -1e-4) & (b >= -1e-4) & (a + b <= 1.0001)
        if not hit.any():
            return self.fallback_y, 1, 0.0, 0.0

        uy = by - ay
        vy = cy - ay
        ys = ay + a * uy + b * vy
        if previous_y is not None:
            hit &= ys <= previous_y + 1.85
            if not hit.any():
                return self.fallback_y, 1, 0.0, 0.0

        ys_filtered = np.where(hit, ys, -1e9)
        best_local = int(np.argmax(ys_filtered))
        best_y = float(ys[best_local])
        d_val = float(safe_d[best_local])
        sx = float((uy[best_local] * vz[best_local] - uz[best_local] * vy[best_local]) / d_val)
        sz = float((ux[best_local] * vy[best_local] - uy[best_local] * vx[best_local]) / d_val)
        surf_type = int(self.tri_types[cand[best_local]])
        return best_y, surf_type, sx, sz

    def query_nearby_for_js(self, x: float, z: float, radius: float = 45.0) -> tuple[list[list[float]], list[list[float]]]:
        """Return compact nearby surface triangles and wall segments for native-course.js at 120 Hz."""
        cs = self._grid_cell
        gx0 = int(math.floor((x - radius) / cs))
        gx1 = int(math.floor((x + radius) / cs))
        gz0 = int(math.floor((z - radius) / cs))
        gz1 = int(math.floor((z + radius) / cs))

        tri_chunks = [self._grid_tris[(gx, gz)] for gx in range(gx0, gx1 + 1) for gz in range(gz0, gz1 + 1) if (gx, gz) in self._grid_tris]
        if tri_chunks:
            t_idx = np.unique(np.concatenate(tri_chunks))
            tb = self.tri_bounds[t_idx]
            keep = (tb[:, 2] >= x - radius) & (tb[:, 0] <= x + radius) & (tb[:, 3] >= z - radius) & (tb[:, 1] <= z + radius)
            t_idx = t_idx[keep][:96]
            tri_rows = np.column_stack([self.tri_verts[t_idx], self.tri_types[t_idx].astype(np.float32)]).tolist()
        else:
            tri_rows = []

        wall_chunks = [self._grid_walls[(gx, gz)] for gx in range(gx0, gx1 + 1) for gz in range(gz0, gz1 + 1) if (gx, gz) in self._grid_walls]
        if wall_chunks:
            w_idx = np.unique(np.concatenate(wall_chunks))[:64]
            wall_rows = self.walls[w_idx, :4].tolist()
        else:
            wall_rows = []

        return tri_rows, wall_rows

    def shift_all(self, dx: float, dz: float) -> None:
        """Shift all collision geometry on a Floating Origin rebase."""
        if len(self.tri_verts):
            self.tri_verts[:, [0, 3, 6]] += dx
            self.tri_verts[:, [2, 5, 8]] += dz
            self.tri_bounds[:, [0, 2]] += dx
            self.tri_bounds[:, [1, 3]] += dz
            self._root = self._build_bvh(np.arange(len(self.tri_verts), dtype=np.int32))
            self._build_grid_tris()
        if len(self.walls):
            self.walls[:, [0, 2]] += dx
            self.walls[:, [1, 3]] += dz
            self._build_grid_walls()
