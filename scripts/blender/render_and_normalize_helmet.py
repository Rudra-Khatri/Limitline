"""
render_and_normalize_helmet.py — Normalizes a downloaded CC0 racing helmet GLB to metric scale
(0.275 m tall, grounded at Z = 0, centered on X/Y) AND renders a 4-angle Cycles studio sheet
so we can verify orientation, silhouette, visor, and UV projection visually.
"""

import os
import sys

import bpy
from mathutils import Vector

def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    src_glb = argv[0]
    out_glb = argv[1]
    out_png = argv[2]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src_glb)

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    bpy.context.view_layer.update()
    corners = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    bmin = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    bmax = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    size = bmax - bmin
    center = (bmin + bmax) * 0.5
    print(f"[HELMET_SRC] raw size={tuple(round(v, 3) for v in size)} center={tuple(round(v, 3) for v in center)}")

    # Normalize to real FIA GT3 helmet height = 0.275 m, bottom flush at Z = 0, centered at (0, 0)
    target_h = 0.275
    scale = target_h / max(1e-4, size.z)
    for o in meshes:
        o.scale *= scale
    bpy.context.view_layer.update()
    corners = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    bmin = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    bmax = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    cx = (bmin.x + bmax.x) * 0.5
    cy = (bmin.y + bmax.y) * 0.5
    for o in meshes:
        o.location.x -= cx
        o.location.y -= cy
        o.location.z -= bmin.z
    bpy.context.view_layer.update()

    # Apply transforms cleanly
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Also build clean cylindrical wrap UV layer "LiveryUV" for live canvas livery projection in Three.js!
    for o in meshes:
        mesh = o.data
        uvs = mesh.uv_layers
        if "UVMap" not in uvs and len(uvs) == 0:
            uvs.new(name="UVMap")
        livery_uv = uvs.get("LiveryUV") or uvs.new(name="LiveryUV")
        import math
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                # Front -Y -> u=0.5; Z normalized 0..1
                th = math.atan2(co.x, -co.y)
                u = 0.5 + th / (2.0 * math.pi)
                v = max(0.0, min(1.0, co.z / target_h))
                livery_uv.data[li].uv = (u, v)

    os.makedirs(os.path.dirname(os.path.abspath(out_glb)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print(f"[HELMET_SRC] Normalized exported {out_glb}: {os.path.getsize(out_glb)/1024:.1f} KB")

    # Render 2x2 Cycles studio contact sheet
    import subprocess
    subprocess.check_call([
        "blender", "--background", "--python", "/opt/scripts/render_studio_sheet.py",
        "--", out_glb, out_png, "28",
    ])


if __name__ == "__main__":
    main()
