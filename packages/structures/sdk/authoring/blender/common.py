# SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
# SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

"""Shared Blender 5.x helpers for deterministic Mailwoman Earth landmark builds.

Maintains four scene collections (`context` locked, `generated`, `artist`, `cameras`),
enforces socket-based artist overrides without executing embedded `.blend` scripts,
renders 8-azimuth visual-review previews, and exports metric glTF binary (`.glb`) files.
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
from typing import Any

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


def reset_scene() -> dict[str, bpy.types.Collection]:
    """Resets Blender to an empty metric scene with the four standard collections."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    collections: dict[str, bpy.types.Collection] = {}
    for name in ("context", "generated", "artist", "cameras"):
        col = bpy.data.collections.new(name)
        scene.collection.children.link(col)
        if name == "context":
            col.hide_select = True
        collections[name] = col
    return collections


def srgb_to_linear(channel: float) -> float:
    """Converts one sRGB channel in [0, 1] to linear light for glTF baseColorFactor."""
    c = max(0.0, min(1.0, channel))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def make_material(
    name: str,
    srgb_hex: str,
    roughness: float = 0.85,
    metallic: float = 0.0,
) -> bpy.types.Material:
    """Creates a Principled BSDF material matching Mailwoman Earth's cartographic palette."""
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    h = srgb_hex.lstrip("#")
    r = srgb_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_to_linear(int(h[4:6], 16) / 255.0)
    mat = bpy.data.materials.new(name=name)
    mat.diffuse_color = (r, g, b, 1.0)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
    return mat


def link_object(obj: bpy.types.Object, collection: bpy.types.Collection) -> bpy.types.Object:
    """Links an object exclusively to `collection`."""
    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def add_box(
    name: str,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    rotation_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    """Creates a flat-shaded metric box centered at `center` with extents `size`."""
    cx, cy, cz = center
    sx, sy, sz = size
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    verts = [
        (-hx, -hy, -hz),
        (hx, -hy, -hz),
        (hx, hy, -hz),
        (-hx, hy, -hz),
        (-hx, -hy, hz),
        (hx, -hy, hz),
        (hx, hy, hz),
        (-hx, hy, hz),
    ]
    faces = [
        (0, 3, 2, 1),
        (4, 5, 6, 7),
        (0, 1, 5, 4),
        (2, 3, 7, 6),
        (1, 2, 6, 5),
        (3, 0, 4, 7),
    ]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = (cx, cy, cz)
    obj.rotation_euler = Euler(rotation_xyz, "XYZ")
    obj.data.materials.append(material)
    return link_object(obj, collection)


def add_prism_extrude_y(
    name: str,
    profile_xz: list[tuple[float, float]],
    y_min: float,
    y_max: float,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    """Extrudes a closed 2D `(x, z)` profile along Y from `y_min` to `y_max`."""
    n = len(profile_xz)
    verts = [(x, y_min, z) for x, z in profile_xz] + [(x, y_max, z) for x, z in profile_xz]
    faces: list[tuple[int, ...]] = [
        tuple(range(n - 1, -1, -1)),
        tuple(range(n, 2 * n)),
    ]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(material)
    return link_object(obj, collection)


def add_tube(
    name: str,
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    radius: float,
    sides: int,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    """Creates a low-poly cylindrical strut or cable segment between `p0` and `p1`."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    delta = v1 - v0
    length = delta.length
    if length < 1e-5:
        raise ValueError(f"degenerate zero-length tube {name}")
    axis = delta.normalized()
    ref = Vector((0.0, 0.0, 1.0)) if abs(axis.z) < 0.9 else Vector((1.0, 0.0, 0.0))
    u = axis.cross(ref).normalized()
    w = axis.cross(u).normalized()

    verts: list[tuple[float, float, float]] = []
    for end in (v0, v1):
        for i in range(sides):
            ang = (2.0 * math.pi * i) / sides
            pt = end + (u * math.cos(ang) + w * math.sin(ang)) * radius
            verts.append((pt.x, pt.y, pt.z))

    faces: list[tuple[int, ...]] = []
    for i in range(sides):
        j = (i + 1) % sides
        faces.append((i, j, sides + j, sides + i))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(material)
    return link_object(obj, collection)


def add_socket_empty(
    name: str,
    location: tuple[float, float, float],
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    """Places a named Empty socket used to connect artist overrides to generated assemblies."""
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = "PLAIN_AXES"
    empty.empty_display_size = 1.5
    empty.location = location
    return link_object(empty, collection)


def load_artist_override(
    artist_dir: Path,
    component_name: str,
    required_sockets: list[str],
    artist_collection: bpy.types.Collection,
) -> dict[str, tuple[float, float, float]] | None:
    """Loads `artist/<component_name>.blend` if present and returns its socket positions.

    Never executes embedded scripts (`use_scripts=False`). Raises `RuntimeError` if any
    required socket Empty is absent so artist files are never silently discarded.
    """
    blend_path = artist_dir / f"{component_name}.blend"
    if not blend_path.exists():
        return None

    with bpy.data.libraries.load(str(blend_path), link=False) as (data_from, data_to):
        data_to.objects = list(data_from.objects)

    loaded: list[bpy.types.Object] = [obj for obj in data_to.objects if obj is not None]
    for obj in loaded:
        link_object(obj, artist_collection)

    bpy.context.view_layer.update()

    sockets: dict[str, tuple[float, float, float]] = {}
    missing: list[str] = []
    for socket_name in required_sockets:
        match = next(
            (obj for obj in loaded if obj.name == socket_name or obj.name.startswith(f"{socket_name}.")),
            None,
        )
        if match is None:
            missing.append(socket_name)
        else:
            pos = match.matrix_world.translation
            sockets[socket_name] = (float(pos.x), float(pos.y), float(pos.z))

    if missing:
        raise RuntimeError(
            f"Artist override conflict in {blend_path.name}: missing required socket(s): {', '.join(missing)}"
        )
    return sockets


def export_glb(out_path: Path, collections_to_export: list[bpy.types.Collection]) -> dict[str, Any]:
    """Exports all mesh objects in `collections_to_export` to binary glTF (`.glb`)."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")

    mesh_count = 0
    tri_count = 0
    for col in collections_to_export:
        for obj in col.objects:
            if obj.type == "MESH":
                obj.select_set(True)
                mesh_count += 1
                mesh = obj.data
                mesh.calc_loop_triangles()
                tri_count += len(mesh.loop_triangles)

    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    return {"path": str(out_path), "meshes": mesh_count, "triangles": tri_count}


def setup_azimuth_cameras(
    cameras_collection: bpy.types.Collection,
    target: tuple[float, float, float],
    distance: float,
    elevation_deg: float = 28.0,
) -> list[bpy.types.Object]:
    """Creates 8 review cameras at 45-degree azimuth steps around `target`."""
    tx, ty, tz = target
    elev_rad = math.radians(elevation_deg)
    horiz = distance * math.cos(elev_rad)
    dz = distance * math.sin(elev_rad)
    cams: list[bpy.types.Object] = []

    for step in range(8):
        az_deg = step * 45
        az_rad = math.radians(az_deg)
        cx = tx + horiz * math.sin(az_rad)
        cy = ty - horiz * math.cos(az_rad)
        cz = tz + dz

        cam_data = bpy.data.cameras.new(f"cam_az_{az_deg:03d}")
        cam_data.lens = 50.0
        cam_obj = bpy.data.objects.new(f"cam_az_{az_deg:03d}", cam_data)
        cam_obj.location = (cx, cy, cz)
        direction = Vector((tx - cx, ty - cy, tz - cz))
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        link_object(cam_obj, cameras_collection)
        cams.append(cam_obj)

    return cams


def render_azimuth_previews(
    out_dir: Path,
    cameras: list[bpy.types.Object],
    resolution: int = 384,
) -> list[str]:
    """Renders 8-azimuth orthographic/perspective check images with Blender Workbench."""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.render.resolution_x = resolution
    scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.world = bpy.data.worlds.new("PreviewWorld")
    scene.world.color = (0.86, 0.90, 0.94)

    out_dir.mkdir(parents=True, exist_ok=True)
    rendered: list[str] = []
    for cam in cameras:
        scene.camera = cam
        img_path = out_dir / f"{cam.name}.png"
        scene.render.filepath = str(img_path)
        bpy.ops.render.render(write_still=True)
        rendered.append(str(img_path))
    return rendered


def write_build_report(report_path: Path, payload: dict[str, Any]) -> None:
    """Writes deterministic build metadata JSON beside exported GLBs."""
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def parse_cli_args(argv: list[str]) -> dict[str, str]:
    """Parses `--key value` pairs and boolean `--flag` switches after Blender's `--` separator."""
    if "--" not in argv:
        return {}
    tail = argv[argv.index("--") + 1 :]
    parsed: dict[str, str] = {}
    i = 0
    while i < len(tail):
        token = tail[i]
        if token.startswith("--"):
            if i + 1 < len(tail) and not tail[i + 1].startswith("--"):
                parsed[token[2:]] = tail[i + 1]
                i += 2
            else:
                parsed[token[2:]] = "1"
                i += 1
        else:
            i += 1
    return parsed
