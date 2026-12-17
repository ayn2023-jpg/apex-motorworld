"""Right-handed, +Z vehicle transforms and WebGPU depth projection."""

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
    return np.array([[a*e+b*d*f, -a*f+b*d*e, b*c, 0],
                     [c*f, c*e, -d, 0],
                     [-b*e+a*d*f, b*f+a*d*e, a*c, 0],
                     [0, 0, 0, 1]], dtype=np.float32)


def quaternion(q):
    x, y, z, w = q
    return np.array([
        [1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w), 0],
        [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w), 0],
        [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y), 0],
        [0, 0, 0, 1],
    ], dtype=np.float32)


def perspective(fovy, aspect, near=.5, far=30000.):
    s = 1 / math.tan(math.radians(fovy) / 2)
    return np.array([[s/aspect,0,0,0],[0,s,0,0],
                     [0,0,far/(near-far),near*far/(near-far)],
                     [0,0,-1,0]],dtype=np.float32)


def look_at(eye, target):
    eye, target = np.asarray(eye), np.asarray(target)
    back = unit(eye-target)
    right = unit(np.cross((0.,1.,0.),back))
    up = np.cross(back,right)
    view = np.eye(4,dtype=np.float32)
    view[:3,:3] = right, up, back
    view[:3,3] = -view[:3,:3] @ eye
    return view
