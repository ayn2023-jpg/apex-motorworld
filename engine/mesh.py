"""Interleaved PBR vertex buffer packing (pos3, normal3, uv2, color3) and primitives."""

from __future__ import annotations

from dataclasses import dataclass
import numpy as np

VERTEX_STRIDE = 44  # 11 * float32 (pos3 + norm3 + uv2 + col3)


@dataclass
class PackedMesh:
    vertices: np.ndarray  # float32 shape (N, 11)
    indices: np.ndarray   # uint32 shape (M,)
    name: str = "mesh"
    tint: tuple[float, float, float, float] = (1.0, 1.0, 1.0, 1.0)
    roughness: float = 0.55
    metalness: float = 0.05
    clearcoat: float = 0.0
    emissive: float = 0.0
    alpha_cutoff: float = 0.0
    normal_strength: float = 0.0
    orm_strength: float = 0.0
    texture_key: str = "default"
    albedo_rgba: bytes | None = None
    albedo_size: tuple[int, int] = (1, 1)


def pack_vertices(
    positions: np.ndarray,
    normals: np.ndarray | None = None,
    uvs: np.ndarray | None = None,
    colors: np.ndarray | None = None,
    indices: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    pos = np.asarray(positions, dtype=np.float32).reshape(-1, 3)
    n = len(pos)
    if indices is None:
        idx = np.arange(n, dtype=np.uint32)
    else:
        idx = np.asarray(indices, dtype=np.uint32).reshape(-1)
    if normals is None:
        norm = compute_vertex_normals(pos, idx)
    else:
        norm = np.asarray(normals, dtype=np.float32).reshape(n, 3)
    uv = np.zeros((n, 2), dtype=np.float32) if uvs is None else np.asarray(uvs, dtype=np.float32).reshape(n, 2)
    col = np.ones((n, 3), dtype=np.float32) if colors is None else np.asarray(colors, dtype=np.float32).reshape(n, 3)
    out = np.empty((n, 11), dtype=np.float32)
    out[:, 0:3] = pos
    out[:, 3:6] = norm
    out[:, 6:8] = uv
    out[:, 8:11] = col
    return np.ascontiguousarray(out), np.ascontiguousarray(idx)


def compute_vertex_normals(positions: np.ndarray, indices: np.ndarray) -> np.ndarray:
    """Fast vectorized NumPy smooth triangle normal computation."""
    norms = np.zeros_like(positions, dtype=np.float32)
    if len(indices) < 3:
        norms[:, 1] = 1.0
        return norms
    tris = indices.reshape(-1, 3)
    v0 = positions[tris[:, 0]]
    v1 = positions[tris[:, 1]]
    v2 = positions[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    np.add.at(norms, tris[:, 0], fn)
    np.add.at(norms, tris[:, 1], fn)
    np.add.at(norms, tris[:, 2], fn)
    lens = np.linalg.norm(norms, axis=1, keepdims=True)
    safe = np.where(lens > 1e-7, lens, 1.0)
    norms = norms / safe
    norms[lens[:, 0] <= 1e-7] = np.array([0.0, 1.0, 0.0], dtype=np.float32)
    return norms


def radial_ocean_clipmap(rings: int = 128, sectors: int = 256, max_radius: float = 16000.0) -> tuple[np.ndarray, np.ndarray]:
    """Generate concentric radial clipmap grid (x, z pairs) centered at camera."""
    r_vals = np.power(np.linspace(0.0, 1.0, rings + 1, dtype=np.float32), 2.45) * max_radius
    theta = np.linspace(0.0, 2.0 * np.pi, sectors + 1, dtype=np.float32)
    rr, tt = np.meshgrid(r_vals, theta, indexing="ij")
    xs = (rr * np.cos(tt)).reshape(-1)
    zs = (rr * np.sin(tt)).reshape(-1)
    verts = np.ascontiguousarray(np.column_stack([xs, zs]).astype(np.float32))

    stride = sectors + 1
    ri = np.arange(rings, dtype=np.uint32)[:, None]
    si = np.arange(sectors, dtype=np.uint32)[None, :]
    a = ri * stride + si
    b = (ri + 1) * stride + si
    c = (ri + 1) * stride + (si + 1)
    d = ri * stride + (si + 1)
    tris = np.stack([a, b, c, a, c, d], axis=-1).reshape(-1)
    return verts, np.ascontiguousarray(tris.astype(np.uint32))
