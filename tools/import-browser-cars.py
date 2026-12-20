"""Convert the supplied vehicle sources using Blender in background mode."""

import argparse
import json
import math
import re
import shutil
import sys
import tempfile
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix, Vector


CAR_SOURCES = {
    "apex-van": "Van Car/Van_Car_1/Van Car 1/Van Car 1.obj",
    "bentley-mulliner": "Bentley Mulliner/bentley+Mulliner.obj",
    "lotus-77": "Lotus 77/loto77.obj",
    "mercedes-eqs": "Mercedes - Realistic Car Rendering/**/mercedes_benz_eqs*.blend",
    "mercedes-amg-gt": "Mercedes AMG GT/Mercedes+AMG+GT.obj",
    "mustang": "Mustang/Mustang/Mustang.fbx",
    "nissan-titan": "Nissan Titan/nissan_titan_4x4.obj",
    "tesla-model-x": "Tesla Model X/Tesla Model X 2016.FBX",
    "toyota-supra": "Toyota Supra/toyota_supra_mk5.obj",
}


FRONT = {"lotus-77": "+x", "mustang": "+x", "tesla-model-x": "-x"}
# The Lotus has one mesh for both tires on each axle. The van shares its tire
# material across all four corners.
AXLE_MESHES = {"Circle.010_Circle.012", "Circle.008_Circle.006"}
TIRES = {
    "bentley-mulliner": r"^[fb][lr]t$",
    "mercedes-amg-gt": r"^[fb][lr]t$",
    "mercedes-eqs": r"^Plane\.00[4-7]$",
    "mustang": r"^M_Wheel.*Tire$",
    "nissan-titan": r"^wheel\.",
    "tesla-model-x": r"^Plane01[2-5]$",
    "toyota-supra": r"_tire_",
}


def stage_obj(path, folder, images):
    staged = folder / path.name
    shutil.copyfile(path, staged)
    with path.open(encoding="utf-8", errors="replace") as source:
        libraries = [line.strip()[7:] for line in source if line.startswith("mtllib ")]
    fallback = next(path.parent.glob("*.mtl"), None)
    for library in libraries:
        material = path.parent / library
        if not material.is_file():
            material = fallback
        if material is None:
            continue
        lines = []
        for line in material.read_text(encoding="utf-8", errors="replace").splitlines():
            fields = line.strip().split(maxsplit=1)
            if len(fields) == 2 and (fields[0].startswith("map_") or fields[0].lower() in {"bump", "norm"}):
                name = fields[1].replace("\\", "/").rsplit("/", 1)[-1]
                image = images.get(name.casefold())
                if image:
                    target = folder / image.name
                    if not target.exists():
                        shutil.copyfile(image, target)
                    line = f"{fields[0]} {image.name}"
            lines.append(line)
        (folder / Path(library).name).write_text("\n".join(lines), encoding="utf-8")
    return staged


def load(path, folder, package):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    images = {p.name.casefold(): p for p in package.rglob("*")
              if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"}}
    suffix = path.suffix.lower()
    if suffix == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(path), load_ui=False, use_scripts=False)
    elif suffix == ".obj":
        bpy.ops.wm.obj_import(filepath=str(stage_obj(path, folder, images)))
    else:
        bpy.ops.import_scene.fbx(filepath=str(path))
    for image in bpy.data.images:
        original = Path(bpy.path.abspath(image.filepath))
        replacement = images.get(original.name.casefold())
        if image.source == "FILE" and not image.packed_file and not original.is_file() and replacement:
            image.filepath = str(replacement)
            image.reload()
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]


def bounds(obj):
    points = [obj.matrix_world @ Vector(point) for point in obj.bound_box]
    return [min(p[i] for p in points) for i in range(3)], [max(p[i] for p in points) for i in range(3)]


def midpoint(obj):
    low, high = bounds(obj)
    return (Vector(low) + Vector(high)) / 2


def partition(obj, classify):
    """Extract wheel faces which share a mesh with the opposite tire or body."""
    original = obj.data
    groups = {classify(face) for face in original.polygons}
    result = {}
    world = obj.matrix_world.copy()
    for group in groups:
        mesh = original.copy()
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[face for face in bm.faces
                                  if classify(original.polygons[face.index]) != group], context="FACES")
        bm.to_mesh(mesh)
        bm.free()
        part = bpy.data.objects.new(f"{obj.name}-{group}", mesh)
        bpy.context.collection.objects.link(part)
        part.matrix_world = world
        result[group] = part
    bpy.data.objects.remove(obj, do_unlink=True)
    return result


def split_wheels(car, objects):
    if car == "apex-van":
        obj = objects[0]
        def classify(face):
            material = obj.data.materials[face.material_index]
            if material and "wheel" in material.name.lower():
                point = obj.matrix_world @ face.center
                return ("front" if point.y < 0 else "rear") + ("+" if point.x > 0 else "-")
            return "body"
        parts = partition(obj, classify)
        body = parts.pop("body")
        return [body, *parts.values()], list(parts.values())
    if car == "lotus-77":
        tires = []
        for obj in list(objects):
            if obj.name in AXLE_MESHES:
                objects.remove(obj)
                parts = partition(obj, lambda face: (obj.matrix_world @ face.center).y > 0)
                tires.extend(parts.values())
        return objects + tires, tires
    return objects, [obj for obj in objects if re.search(TIRES[car], obj.name, re.I)]


def align_tesla_doors(objects):
    # This FBX stores the side glass and interior panels in a presentation
    # pose. Register those assemblies against the closed exterior door skins.
    named = {obj.name: obj for obj in objects}
    translations = []
    for corner in ("FL", "FR", "RL", "RR"):
        anchor = midpoint(named[f"Door_{corner}"])
        glass = midpoint(named[f"Door_Glass_{corner}"])
        displacement = Vector((anchor.x - glass.x - .11, anchor.y - glass.y, 0))
        for prefix in ("Door_Glass", "Door_Glass_Frame", "Door_Interior", "Door_Glass_Roof"):
            obj = named.get(f"{prefix}_{corner}")
            if obj:
                translations.append((obj, Matrix.Translation(displacement) @ obj.matrix_world))
        fixed = named.get(f"Door_FixedGlass_{corner}")
        if fixed:
            position = midpoint(fixed)
            shift = Vector((anchor.x - .43 - position.x, anchor.y - position.y, .11))
            translations.append((fixed, Matrix.Translation(shift) @ fixed.matrix_world))
    return {obj: matrix for obj, matrix in translations}


def export_car(car, objects, output, temporary):
    if car == "nissan-titan":
        objects = [obj for obj in objects if midpoint(obj).x > -1.65]
    objects, tires = split_wheels(car, objects)
    if len(tires) != 4:
        raise ValueError(f"{car}: expected four tires, found {[obj.name for obj in tires]}")
    turn = Matrix.Rotation({"+x": -math.pi / 2, "-x": math.pi / 2, "-y": 0}[FRONT.get(car, "-y")], 4, "Z")
    door_poses = align_tesla_doors(objects) if car == "tesla-model-x" else {}
    matrices = [(obj, turn @ door_poses.get(obj, obj.matrix_world)) for obj in objects]
    for obj, matrix in matrices:
        obj.animation_data_clear()
        obj.parent = None
        obj.matrix_world = matrix
    bpy.context.view_layer.update()
    lows, highs = zip(*(bounds(obj) for obj in objects))
    low = Vector([min(v[i] for v in lows) for i in range(3)])
    high = Vector([max(v[i] for v in highs) for i in range(3)])
    center = (low + high) / 2
    shift = Vector((-center.x, -center.y, -low.z))
    for obj in objects:
        obj.location += shift
    bpy.context.view_layer.update()
    hubs = {}
    for tire in tires:
        center = midpoint(tire)
        corner = ("F" if center.y < 0 else "R") + ("L" if center.x > 0 else "R")
        if corner in hubs:
            raise ValueError(f"{car}: duplicate wheel corner {corner}")
        hubs[corner] = (tire, center, bounds(tire))
    pivots = []
    # Wrap the original tire and any separate rim meshes in the game's hub
    # convention. Static calipers and suspension remain with the body.
    for corner, (tire, center, (low, high)) in hubs.items():
        hub = bpy.data.objects.new(f"Wheel_{corner}", None)
        bpy.context.collection.objects.link(hub)
        hub.location = center
        pivots.append(hub)
        for obj in objects:
            name = obj.name.lower()
            if obj != tire:
                if obj in tires or obj.parent or any(term in name for term in ("brake", "axle", "shock", "rotor")):
                    continue
                bottom, top = bounds(obj)
                margin = (high[2] - low[2]) * .06
                if not all(low[i] - margin <= bottom[i] <= top[i] <= high[i] + margin for i in range(3)):
                    continue
            original = obj.matrix_world.copy()
            obj.parent = hub
            obj.matrix_parent_inverse = Matrix.Identity(4)
            obj.matrix_basis = Matrix.Translation(-center) @ original
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.hide_set(False)
        obj.hide_viewport = False
        obj.select_set(True)
        if obj.name.lower().startswith(("steeringwheel", "steer", "m_steeringwheel")):
            obj.name = "Steering_Wheel"
    for hub in pivots:
        hub.select_set(True)
    glb = temporary / f"{car}.glb"
    bpy.ops.export_scene.gltf(filepath=str(glb), export_format="GLB", use_selection=True,
                              export_apply=True, export_animations=False, export_image_format="AUTO")
    output.mkdir(parents=True, exist_ok=True)
    for obj in objects:
        obj.data.calc_loop_triangles()
    print("SOURCE TRIANGLES", car, sum(len(obj.data.loop_triangles) for obj in objects), flush=True)
    parts = []
    with glb.open("rb") as source:
        while chunk := source.read(60 * 1024 * 1024):
            name = f"{car}.glb.part{len(parts)}"
            (output / name).write_bytes(chunk)
            parts.append({"name": name, "size": len(chunk)})
    (output / f"{car}.glb.json").write_text(
        json.dumps({"size": glb.stat().st_size, "parts": parts}) + "\n", encoding="utf-8")
    print("EXPORTED", car, sorted(hubs), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("car", choices=CAR_SOURCES)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    path = next(args.source.glob(CAR_SOURCES[args.car]))
    with tempfile.TemporaryDirectory(prefix="gt-car-") as directory:
        temporary = Path(directory)
        objects = load(path, temporary, args.source / CAR_SOURCES[args.car].split("/")[0])
        if args.output:
            export_car(args.car, objects, args.output, temporary)
        else:
            print("CAR", args.car, len(objects))
            for item in sorted(objects, key=lambda item: len(item.data.polygons), reverse=True)[:35]:
                low, high = bounds(item)
                print("PART", item.name, len(item.data.polygons),
                      [round(x, 3) for x in low], [round(x, 3) for x in high])


if __name__ == "__main__":
    main()
