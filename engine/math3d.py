"""Right-handed, +Z vehicle transforms, CSM orthographic matrices, and frustum culling."""

import math

import numpy as np


def unit(v):
    return v / max(1e-9, np.linalg.norm(v))


def translation(p):
    m = np.eye(4, dtype=np.float32)
    m[:3, 3] = p
    return m


def scale(s):
    return np.diag((*np.broadcast_to(s, (3,)), 1)).astype(np.float32)


def rotation(yaw=0.0, pitch=0.0, roll=0.0):
    a, b = math.cos(yaw), math.sin(yaw)
    c, d = math.cos(pitch), math.sin(pitch)
    e, f = math.cos(roll), math.sin(roll)
    return np.array([[a * e + b * d * f, -a * f + b * d * e, b * c, 0],
                     [c * f, c * e, -d, 0],
                     [-b * e + a * d * f, b * f + a * d * e, a * c, 0],
                     [0, 0, 0, 1]], dtype=np.float32)


def quaternion(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0],
        [0, 0, 0, 1],
    ], dtype=np.float32)


def perspective(fovy, aspect, near=0.5, far=30000.):
    s = 1 / math.tan(math.radians(fovy) / 2)
    return np.array([[s / aspect, 0, 0, 0], [0, s, 0, 0],
                     [0, 0, far / (near - far), near * far / (near - far)],
                     [0, 0, -1, 0]], dtype=np.float32)


def orthographic(left, right, bottom, top, near, far):
    return np.array([
        [2.0 / (right - left), 0, 0, -(right + left) / (right - left)],
        [0, 2.0 / (top - bottom), 0, -(top + bottom) / (top - bottom)],
        [0, 0, 1.0 / (near - far), near / (near - far)],
        [0, 0, 0, 1],
    ], dtype=np.float32)


def look_at(eye, target):
    eye, target = np.asarray(eye, dtype=np.float64), np.asarray(target, dtype=np.float64)
    back = unit(eye - target)
    up_ref = np.array((0., 0., 1.)) if abs(back[1]) > 0.999 else np.array((0., 1., 0.))
    right = unit(np.cross(up_ref, back))
    up = np.cross(back, right)
    view = np.eye(4, dtype=np.float32)
    view[:3, :3] = right, up, back
    view[:3, 3] = -view[:3, :3] @ eye
    return view


def csm_matrix(center, sun_dir, radius):
    center = np.asarray(center, dtype=np.float64)
    sun = unit(np.asarray(sun_dir, dtype=np.float64))
    texel = (2.0 * radius) / 2048.0
    snapped = np.floor(center / texel) * texel
    eye = snapped + sun * (radius * 2.5 + 150.0)
    view = look_at(eye, snapped)
    proj = orthographic(-radius, radius, -radius, radius, 1.0, radius * 5.0 + 350.0)
    return proj @ view


def frustum_planes(vp):
    """Extract 6 normalized clip planes from view-projection matrix."""
    planes = np.array([
        vp[3] + vp[0],
        vp[3] - vp[0],
        vp[3] + vp[1],
        vp[3] - vp[1],
        vp[2],
        vp[3] - vp[2],
    ], dtype=np.float32)
    norms = np.linalg.norm(planes[:, :3], axis=1, keepdims=True)
    return planes / np.maximum(norms, 1e-8)


def sphere_visible(planes, center, radius):
    """Fast O(1) sphere-vs-frustum check."""
    dists = planes[:, :3] @ center + planes[:, 3]
    return bool(np.all(dists >= -radius))
