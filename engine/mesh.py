"""Shared CPU-side mesh representation with bounding spheres for O(1) frustum culling."""

from dataclasses import dataclass, field

import numpy as np


@dataclass
class Material:
    color: tuple = (1., 1., 1., 1.)
    roughness: float = .72
    metalness: float = 0.
    albedo: bytes | None = None
    normal: bytes | None = None
    orm: bytes | None = None
    clearcoat: float = 0.
    alpha_cutoff: float = 0.
    paint: bool = False
    water: bool = False
    emissive: float = 0.
    double_sided: bool = False


@dataclass
class Part:
    vertices: np.ndarray
    indexes: np.ndarray
    material: Material
    transform: np.ndarray = field(default_factory=lambda: np.eye(4, dtype=np.float32))
    name: str = ""
    pivot: np.ndarray | None = None
    bounds_center: np.ndarray = field(default_factory=lambda: np.zeros(3, dtype=np.float32))
    bounds_radius: float = 1.0


def vertex_normals(vertices, indexes):
    faces = indexes.reshape(-1, 3)
    a, b, c = (vertices[faces[:, i]] for i in range(3))
    cross = np.cross(b - a, c - a)
    normals = np.zeros_like(vertices)
    for i in range(3):
        np.add.at(normals, faces[:, i], cross)
    return normals / np.maximum(1e-9, np.linalg.norm(normals, axis=1, keepdims=True))


def part(points, indices, material, normals=None, uv=None, colors=None, **extra):
    points = np.asarray(points, dtype=np.float32).reshape(-1, 3)
    indices = np.asarray(indices, dtype=np.uint32).reshape(-1)
    if normals is None:
        normals = vertex_normals(points, indices)
    if uv is None:
        uv = points[:, [0, 2]] * .18
    if colors is None:
        colors = np.ones((len(points), 3), dtype=np.float32)
    if len(points):
        lo = points.min(axis=0)
        hi = points.max(axis=0)
        center = (lo + hi) * 0.5
        radius = float(np.linalg.norm(hi - center)) + 1.0
    else:
        center = np.zeros(3, dtype=np.float32)
        radius = 1.0
    return Part(
        np.column_stack((points, normals, uv, colors)).astype(np.float32),
        indices,
        material,
        bounds_center=center.astype(np.float32),
        bounds_radius=radius,
        **extra,
    )
