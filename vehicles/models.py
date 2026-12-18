"""Loader for all 17 original cars and 10 original airplanes (.glb, .glb.gz, .bin.gz, .fleet.gz) with PBR + clearcoat."""

from __future__ import annotations

import gzip
import io
import json
import math
import re
import struct
from dataclasses import dataclass, field
from pathlib import Path
import numpy as np
from PIL import Image

from engine.math3d import model_trs
from engine.mesh import PackedMesh, compute_vertex_normals, pack_vertices
from engine.paths import resolve_asset

COMPONENT_DTYPES = {
    5120: (np.int8, 127.0),
    5121: (np.uint8, 255.0),
    5122: (np.int16, 32767.0),
    5123: (np.uint16, 65535.0),
    5125: (np.uint32, 4294967295.0),
    5126: (np.float32, 1.0),
}
TYPE_COUNTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}

PAINT_CHOICES = {
    "factory": None,
    "vermilion": (0.67, 0.15, 0.09, 1.0),
    "marine": (0.12, 0.27, 0.43, 1.0),
    "silver": (0.64, 0.67, 0.70, 1.0),
    "pearl": (0.80, 0.82, 0.80, 1.0),
    "midnight": (0.08, 0.09, 0.11, 1.0),
    "forest": (0.09, 0.24, 0.20, 1.0),
    "saffron": (0.82, 0.58, 0.16, 1.0),
    "violet": (0.31, 0.24, 0.44, 1.0),
}

FINISH_CHOICES = {
    "factory": (0.20, 0.55, 0.92),
    "gloss": (0.17, 0.52, 1.0),
    "satin": (0.41, 0.37, 0.41),
    "matte": (0.76, 0.15, 0.04),
}


@dataclass
class VehicleRig:
    """Loaded 3D vehicle with preserved body, animated wheel/propeller sub-parts, and dimensions."""

    kind: str
    vehicle_id: str
    name: str
    dimensions: tuple[float, float, float]  # (width, height, length)
    body_meshes: list[PackedMesh] = field(default_factory=list)
    wheel_meshes: list[tuple[PackedMesh, tuple[float, float, float], bool]] = field(default_factory=list)
    prop_meshes: list[tuple[PackedMesh, tuple[float, float, float]]] = field(default_factory=list)


def _quat_to_mat4(q: list[float]) -> np.ndarray:
    x, y, z, w = q
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    return np.array([
        [1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy), 0.0],
        [2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx), 0.0],
        [2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy), 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ], dtype=np.float32)


def _node_matrix(node: dict) -> np.ndarray:
    if "matrix" in node:
        return np.array(node["matrix"], dtype=np.float32).reshape(4, 4).T
    t = node.get("translation", [0.0, 0.0, 0.0])
    r = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
    s = node.get("scale", [1.0, 1.0, 1.0])
    m = _quat_to_mat4(r)
    m = m @ np.diag([float(s[0]), float(s[1]), float(s[2]), 1.0]).astype(np.float32)
    m[0, 3], m[1, 3], m[2, 3] = float(t[0]), float(t[1]), float(t[2])
    return m


def _read_accessor(doc: dict, bin_blob: bytes, acc_idx: int) -> np.ndarray:
    acc = doc["accessors"][acc_idx]
    bv = doc["bufferViews"][acc["bufferView"]]
    comp_type = acc["componentType"]
    dtype, norm_div = COMPONENT_DTYPES[comp_type]
    count = int(acc["count"])
    n_comp = TYPE_COUNTS[acc["type"]]
    item_bytes = np.dtype(dtype).itemsize * n_comp
    stride = int(bv.get("byteStride") or item_bytes)
    offset = int(bv.get("byteOffset", 0)) + int(acc.get("byteOffset", 0))

    if stride == item_bytes:
        arr = np.frombuffer(bin_blob, dtype=dtype, count=count * n_comp, offset=offset).reshape(count, n_comp)
    else:
        raw = np.frombuffer(bin_blob, dtype=np.uint8, count=count * stride, offset=offset).reshape(count, stride)
        arr = np.ascontiguousarray(raw[:, :item_bytes]).view(dtype).reshape(count, n_comp)

    if comp_type != 5126 and acc.get("normalized", False):
        arr = arr.astype(np.float32) / norm_div
    elif comp_type == 5126:
        arr = arr.astype(np.float32)
    return arr if n_comp > 1 else arr[:, 0]


def _decode_glb(path: Path) -> tuple[dict, bytes]:
    raw = path.read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    if raw[:4] != b"glTF":
        raise ValueError(f"Invalid GLB header in {path}")
    chunk0_len = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + chunk0_len].decode("utf-8"))
    chunk1_offset = 20 + chunk0_len
    chunk1_len = struct.unpack_from("<I", raw, chunk1_offset)[0]
    bin_blob = raw[chunk1_offset + 8 : chunk1_offset + 8 + chunk1_len]
    return doc, bin_blob


def _decode_image(doc: dict, bin_blob: bytes, tex_idx: int) -> tuple[bytes, tuple[int, int]] | None:
    try:
        tex = doc["textures"][tex_idx]
        img_def = doc["images"][tex["source"]]
        if "bufferView" not in img_def:
            return None
        bv = doc["bufferViews"][img_def["bufferView"]]
        start = int(bv.get("byteOffset", 0))
        length = int(bv["byteLength"])
        pil = Image.open(io.BytesIO(bin_blob[start : start + length])).convert("RGBA")
        return pil.tobytes(), pil.size
    except Exception:
        return None


def _parse_glb_parts(path: Path, skip_regex: str | None = None) -> list[tuple[str, str, PackedMesh]]:
    doc, bin_blob = _decode_glb(path)
    nodes = doc.get("nodes", [])
    scenes = doc.get("scenes", [])
    roots = scenes[doc.get("scene", 0)].get("nodes", []) if scenes else list(range(len(nodes)))

    tex_cache: dict[int, tuple[bytes, tuple[int, int]] | None] = {}
    parts: list[tuple[str, str, PackedMesh]] = []

    def walk(node_idx: int, parent_mat: np.ndarray, inherited_name: str) -> None:
        node = nodes[node_idx]
        name = node.get("name") or inherited_name or f"node_{node_idx}"
        if skip_regex and re.search(skip_regex, name, re.IGNORECASE):
            return
        local_mat = _node_matrix(node)
        world_mat = parent_mat @ local_mat
        norm_mat = np.linalg.inv(world_mat[:3, :3]).T if abs(np.linalg.det(world_mat[:3, :3])) > 1e-8 else np.eye(3, dtype=np.float32)

        if "mesh" in node:
            mesh_def = doc["meshes"][node["mesh"]]
            for prim in mesh_def.get("primitives", []):
                attrs = prim.get("attributes", {})
                if "POSITION" not in attrs:
                    continue
                pos = _read_accessor(doc, bin_blob, attrs["POSITION"]).astype(np.float32)
                n_verts = len(pos)
                if "NORMAL" in attrs:
                    nrm = _read_accessor(doc, bin_blob, attrs["NORMAL"]).astype(np.float32)
                else:
                    nrm = None
                uv = _read_accessor(doc, bin_blob, attrs["TEXCOORD_0"]).astype(np.float32) if "TEXCOORD_0" in attrs else np.zeros((n_verts, 2), dtype=np.float32)
                if "COLOR_0" in attrs:
                    col = _read_accessor(doc, bin_blob, attrs["COLOR_0"]).astype(np.float32)[:, :3]
                else:
                    col = np.ones((n_verts, 3), dtype=np.float32)
                if "indices" in prim:
                    idx = _read_accessor(doc, bin_blob, prim["indices"]).astype(np.uint32)
                else:
                    idx = np.arange(n_verts, dtype=np.uint32)

                # Bake hierarchy transform into vertex space
                hom = np.column_stack([pos, np.ones(n_verts, dtype=np.float32)])
                pos_w = (hom @ world_mat.T)[:, :3]
                if nrm is not None:
                    nrm_w = nrm @ norm_mat.T
                    lens = np.linalg.norm(nrm_w, axis=1, keepdims=True)
                    nrm_w = nrm_w / np.where(lens > 1e-6, lens, 1.0)
                else:
                    nrm_w = compute_vertex_normals(pos_w, idx)

                mat_idx = prim.get("material", -1)
                mat_def = doc["materials"][mat_idx] if 0 <= mat_idx < len(doc.get("materials", [])) else {}
                mat_name = mat_def.get("name", "")
                pbr = mat_def.get("pbrMetallicRoughness", {})
                tint = tuple(float(c) for c in pbr.get("baseColorFactor", [1.0, 1.0, 1.0, 1.0]))
                rough = float(pbr.get("roughnessFactor", 0.35))
                metal = float(pbr.get("metallicFactor", 0.25))
                cc = float(mat_def.get("extensions", {}).get("KHR_materials_clearcoat", {}).get("clearcoatFactor", 0.0))
                emissive_vec = mat_def.get("emissiveFactor", [0.0, 0.0, 0.0])
                emissive = float(max(emissive_vec))

                albedo_bytes = None
                albedo_size = (1, 1)
                if "baseColorTexture" in pbr:
                    ti = pbr["baseColorTexture"]["index"]
                    if ti not in tex_cache:
                        tex_cache[ti] = _decode_image(doc, bin_blob, ti)
                    if tex_cache[ti] is not None:
                        albedo_bytes, albedo_size = tex_cache[ti]

                verts, idxs = pack_vertices(pos_w, nrm_w, uv, col, idx)
                pmesh = PackedMesh(
                    vertices=verts,
                    indices=idxs,
                    name=name,
                    tint=tint,
                    roughness=rough,
                    metalness=metal,
                    clearcoat=max(cc, 0.85 if metal > 0.3 else 0.15),
                    emissive=emissive,
                    albedo_rgba=albedo_bytes,
                    albedo_size=albedo_size,
                )
                parts.append((name, mat_name, pmesh))

        for child in node.get("children", []):
            walk(child, world_mat, name)

    for r in roots:
        walk(r, np.eye(4, dtype=np.float32), "")
    return parts


def _load_delivery_truck_bin(path: Path) -> PackedMesh:
    raw = gzip.decompress(path.read_bytes())
    vcount, icount = struct.unpack_from("<II", raw, 0)
    off = 8
    pos = np.frombuffer(raw, dtype=np.float32, count=vcount * 3, offset=off).reshape(vcount, 3)
    off += vcount * 12
    nrm = np.frombuffer(raw, dtype=np.float32, count=vcount * 3, offset=off).reshape(vcount, 3)
    off += vcount * 12
    col = np.frombuffer(raw, dtype=np.float32, count=vcount * 3, offset=off).reshape(vcount, 3)
    off += vcount * 12
    idx = np.frombuffer(raw, dtype=np.uint32, count=icount, offset=off)
    verts, idxs = pack_vertices(pos, nrm, None, col, idx)
    return PackedMesh(vertices=verts, indices=idxs, name="delivery-truck", roughness=0.38, metalness=0.22, clearcoat=0.65)


def _load_fleet_gz(path: Path) -> PackedMesh:
    raw = path.read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    count, length, scale = struct.unpack_from("<IIf", raw, 0)
    src = np.frombuffer(raw, dtype=np.int16, count=count * 3, offset=12).reshape(count, 3).astype(np.float32) * scale
    cols_u8 = np.frombuffer(raw, dtype=np.uint8, count=count * 3, offset=12 + count * 6).reshape(count, 3).astype(np.float32) / 255.0
    cols = np.where(cols_u8 < 0.04045, cols_u8 / 12.92, np.power((cols_u8 + 0.055) / 1.055, 2.4)).astype(np.float32)
    idx = np.frombuffer(raw, dtype=np.uint16, count=length, offset=12 + count * 9).astype(np.uint32)
    verts, idxs = pack_vertices(src, None, None, cols, idx)
    return PackedMesh(vertices=verts, indices=idxs, name=path.stem, roughness=0.38, metalness=0.28, clearcoat=0.85)


def _normalize_rig_parts(
    parts: list[tuple[str, str, PackedMesh]],
    target_length: float | None = None,
    rotate_y: float = 0.0,
) -> tuple[list[tuple[str, str, PackedMesh]], tuple[float, float, float]]:
    all_pts = np.vstack([p.vertices[:, 0:3] for _, _, p in parts])
    if abs(rotate_y) > 1e-6:
        c, s = math.cos(rotate_y), math.sin(rotate_y)
        rmat = np.array([[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]], dtype=np.float32)
        for _, _, p in parts:
            p.vertices[:, 0:3] = p.vertices[:, 0:3] @ rmat.T
            p.vertices[:, 3:6] = p.vertices[:, 3:6] @ rmat.T
        all_pts = np.vstack([p.vertices[:, 0:3] for _, _, p in parts])

    mn = all_pts.min(axis=0)
    mx = all_pts.max(axis=0)
    size = mx - mn
    scale = float(target_length / max(size[2], 1e-4)) if target_length else 1.0
    cx = float((mn[0] + mx[0]) * 0.5)
    cz = float((mn[2] + mx[2]) * 0.5)
    miny = float(mn[1])
    for _, _, p in parts:
        p.vertices[:, 0] = (p.vertices[:, 0] - cx) * scale
        p.vertices[:, 1] = (p.vertices[:, 1] - miny) * scale
        p.vertices[:, 2] = (p.vertices[:, 2] - cz) * scale
    dims = (float(size[0] * scale), float(size[1] * scale), float(size[2] * scale))
    return parts, dims


def load_car_rig(car_spec: dict, tune: dict | None = None) -> VehicleRig:
    """Load any of the 17 original cars preserving wheels, paint, clearcoat, and dimensions."""
    cid = car_spec["id"]
    model = car_spec["model"]
    tune = tune or {}
    paint_override = PAINT_CHOICES.get(tune.get("paint", "factory"))
    rough_over, metal_over, cc_over = FINISH_CHOICES.get(tune.get("finish", "factory"), FINISH_CHOICES["factory"])

    if model == "commercial-truck":
        parts = [("body", "paint", _load_delivery_truck_bin(resolve_asset("vehicles", "baked", "delivery-truck.bin.gz")))]
        parts, dims = _normalize_rig_parts(parts, target_length=6.8)
    elif model == "commercial-bus":
        parts = _parse_glb_parts(resolve_asset("vehicles", "baked", "zedone.glb.gz"), skip_regex=r"^prakash")
        parts, dims = _normalize_rig_parts(parts, target_length=11.80, rotate_y=0.0)
    elif model == "commercial-semi":
        parts = _parse_glb_parts(resolve_asset("vehicles", "baked", "daf-xf.glb.gz"))
        parts, dims = _normalize_rig_parts(parts, target_length=16.95, rotate_y=math.pi * 0.5)
    else:
        glb_path = resolve_asset("dist", "assets", "cars", f"{model}.glb.gz")
        parts = _parse_glb_parts(glb_path)
        parts, dims = _normalize_rig_parts(parts)

    rig = VehicleRig(kind="car", vehicle_id=cid, name=car_spec["name"], dimensions=dims)
    for node_name, mat_name, mesh in parts:
        lname = f"{node_name} {mat_name}".lower()
        is_wheel = any(k in lname for k in ("wheel", "tyre", "tire", "rim"))
        is_glass = any(k in lname for k in ("glass", "window", "windscreen", "visor"))
        is_tire = any(k in lname for k in ("tyre", "tire", "rubber"))

        if not is_glass and not is_tire and not is_wheel:
            if paint_override is not None and any(k in lname for k in ("body", "paint", "cab", "zedonecolor", "car", "chassis", "hood", "door", "shell")):
                mesh.tint = paint_override
            mesh.roughness = rough_over
            mesh.metalness = metal_over
            mesh.clearcoat = cc_over
        elif is_glass:
            mesh.roughness = 0.06
            mesh.metalness = 0.10
            mesh.clearcoat = 1.0

        if is_wheel:
            center = mesh.vertices[:, 0:3].mean(axis=0)
            mesh.vertices[:, 0:3] -= center
            is_front = float(center[2]) > 0.0
            rig.wheel_meshes.append((mesh, (float(center[0]), float(center[1]), float(center[2])), is_front))
        else:
            rig.body_meshes.append(mesh)
    return rig


def load_plane_rig(plane_spec: dict) -> VehicleRig:
    """Load any of the 10 original airplanes (.glb or .fleet.gz) preserving dimensions and PBR metal/clearcoat."""
    pid = plane_spec["id"]
    asset_id = plane_spec.get("modelId", pid)
    target_len = float(plane_spec.get("length", 39.0))

    if asset_id == "classic":
        parts = _parse_glb_parts(resolve_asset("dist", "assets", "aircraft", "airliner.glb"))
        parts, dims = _normalize_rig_parts(parts, target_length=target_len)
    elif asset_id == "a320":
        parts = _parse_glb_parts(resolve_asset("dist", "assets", "aircraft", "a320.glb"))
        parts, dims = _normalize_rig_parts(parts, target_length=target_len, rotate_y=-math.pi * 0.5)
    else:
        mesh = _load_fleet_gz(resolve_asset("dist", "assets", "aircraft", f"{asset_id}.fleet.gz"))
        parts, dims = _normalize_rig_parts([("airframe", "livery", mesh)], target_length=target_len)

    rig = VehicleRig(kind="plane", vehicle_id=pid, name=plane_spec["name"], dimensions=dims)
    for node_name, _, mesh in parts:
        mesh.roughness = 0.28
        mesh.metalness = 0.42
        mesh.clearcoat = 0.90
        if "prop" in node_name.lower() or "fan" in node_name.lower():
            c = mesh.vertices[:, 0:3].mean(axis=0)
            mesh.vertices[:, 0:3] -= c
            rig.prop_meshes.append((mesh, (float(c[0]), float(c[1]), float(c[2]))))
        else:
            rig.body_meshes.append(mesh)
    return rig


def build_vehicle_transforms(rig: VehicleRig, state: dict, wheel_spin_angle: float) -> list[tuple[PackedMesh, np.ndarray]]:
    """Compute world model matrices for vehicle body and animated wheels/props."""
    pos = (float(state.get("x", 0.0)), float(state.get("y", 0.0)), float(state.get("z", 0.0)))
    yaw = float(state.get("yaw", 0.0))
    pitch = float(state.get("pitch", 0.0))
    roll = float(state.get("bank", state.get("roll", 0.0)))
    steer = float(state.get("steer", 0.0))

    base_mat = model_trs(pos, yaw=yaw, pitch=pitch, roll=roll)
    out: list[tuple[PackedMesh, np.ndarray]] = []
    for m in rig.body_meshes:
        out.append((m, base_mat))
    for wm, offset, is_front in rig.wheel_meshes:
        local = model_trs(offset, yaw=steer * 0.48 if is_front else 0.0, pitch=wheel_spin_angle)
        out.append((wm, base_mat @ local))
    for pm, offset in rig.prop_meshes:
        local = model_trs(offset, roll=wheel_spin_angle * 4.0)
        out.append((pm, base_mat @ local))
    return out
