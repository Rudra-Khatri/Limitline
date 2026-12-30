"""
render_studio_sheet.py — Headless 2x2 Cycles CPU studio contact sheet renderer for GLB QA.

Works reliably in Linux cloud containers without GPU/EGL. Renders:
  Top-Left     : Front 3/4 hero view
  Top-Right    : Rear 3/4 view
  Bottom-Left  : Side orthographic profile (grounding & proportions check)
  Bottom-Right : Tight front close-up (shading, visor/eyes, hardware detail)

Usage:
  blender --background --python scripts/blender/render_studio_sheet.py -- <input.glb> <out.png> [samples]
"""

import math
import os
import sys

import bpy
from mathutils import Vector


def setup_studio(center: Vector, radius: float, samples: int):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False  # Works everywhere without OpenImageDenoise lib requirements
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 3
    scene.render.resolution_x = 640
    scene.render.resolution_y = 480
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.25

    # Clean dark cyclorama world gradient
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.045, 0.055, 0.072, 1.0)
    bg.inputs["Strength"].default_value = 0.55

    # Matte studio floor plane right at min_z
    bpy.ops.mesh.primitive_plane_add(size=max(4.0, radius * 18.0), location=(center.x, center.y, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("StudioFloor")
    fmat.use_nodes = True
    fbsdf = fmat.node_tree.nodes.get("Principled BSDF")
    fbsdf.inputs["Base Color"].default_value = (0.08, 0.09, 0.11, 1.0)
    fbsdf.inputs["Roughness"].default_value = 0.52
    floor.data.materials.append(fmat)

    def add_area(name, offset_vec, power, size, color):
        ldata = bpy.data.lights.new(name, type="AREA")
        ldata.energy = power * max(0.08, radius * radius * 9.0)
        ldata.shape = "RECTANGLE"
        ldata.size = size * radius * 2.2
        ldata.size_y = size * radius * 1.4
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        scene.collection.objects.link(lobj)
        lobj.location = center + offset_vec * radius
        direction = center - lobj.location
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    # Crisp motorsport softbox 3-point + top rim rig
    add_area("Key", Vector((-2.6, -2.8, 2.2)), 42.0, 1.15, (1.0, 0.98, 0.95))
    add_area("Fill", Vector((3.0, -1.4, 1.2)), 16.0, 1.4, (0.78, 0.88, 1.0))
    add_area("Rim", Vector((0.8, 3.2, 2.4)), 34.0, 1.5, (0.94, 0.96, 1.0))
    add_area("TopStrip", Vector((0.0, -0.3, 3.2)), 20.0, 1.6, (1.0, 1.0, 1.0))


def point_camera(cam_obj, pos: Vector, target: Vector, ortho=False, ortho_scale=1.0, lens=52.0):
    cam_obj.location = pos
    direction = target - pos
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam_obj.data.type = "ORTHO" if ortho else "PERSP"
    cam_obj.data.ortho_scale = ortho_scale
    cam_obj.data.lens = lens
    cam_obj.data.clip_start = 0.01
    cam_obj.data.clip_end = 100.0


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    glb_path = argv[0]
    out_png = argv[1]
    samples = int(argv[2]) if len(argv) >= 3 else 24

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    bpy.context.view_layer.update()
    corners = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    xs = [c.x for c in corners]
    ys = [c.y for c in corners]
    zs = [c.z for c in corners]
    bmin = Vector((min(xs), min(ys), min(zs)))
    bmax = Vector((max(xs), max(ys), max(zs)))
    center = (bmin + bmax) * 0.5
    size = bmax - bmin
    radius = max(size.x, size.y, size.z) * 0.55

    setup_studio(center, radius, samples)

    cdata = bpy.data.cameras.new("Cam")
    cam = bpy.data.objects.new("Cam", cdata)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam

    tall = size.z > max(size.x, size.y) * 1.15
    dist = radius * (3.75 if tall else 3.25)
    head_focus = center + Vector((0.0, 0.0, size.z * (0.34 if tall else 0.06)))
    views = [
        ("front34", center + Vector((-0.78, -0.88, 0.20)).normalized() * dist, center, False, 1.0, 50.0 if tall else 56.0),
        ("rear34", center + Vector((0.82, 0.86, 0.24)).normalized() * dist, center, False, 1.0, 50.0 if tall else 56.0),
        ("side", center + Vector((-dist * 1.1, 0.0, 0.0)), center, True, radius * (2.55 if tall else 2.35), 50.0),
        ("closeup", head_focus + Vector((0.20, -1.0, 0.10)).normalized() * (dist * (0.36 if tall else 0.72)), head_focus, False, 1.0, 58.0),
    ]

    tmp_paths = []
    out_dir = os.path.dirname(os.path.abspath(out_png))
    os.makedirs(out_dir, exist_ok=True)
    for name, pos, tgt, ortho, oscale, lens in views:
        point_camera(cam, pos, tgt, ortho, oscale, lens)
        p = os.path.join(out_dir, f"_tmp_{name}.png")
        bpy.context.scene.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    # Stitch 2x2 contact sheet using Blender's built-in Image API (zero PIL dependency!)
    imgs = [bpy.data.images.load(p) for p in tmp_paths]
    w, h = imgs[0].size[0], imgs[0].size[1]
    sheet = bpy.data.images.new("Sheet", width=w * 2, height=h * 2, alpha=False)
    dst = [0.0] * (w * 2 * h * 2 * 4)

    def blit(src_img, ox, oy):
        src = list(src_img.pixels)
        for y in range(h):
            s_start = y * w * 4
            d_start = ((oy + y) * (w * 2) + ox) * 4
            dst[d_start:d_start + w * 4] = src[s_start:s_start + w * 4]

    # Top row (Blender Y=h..2h): front34 (left), rear34 (right)
    # Bottom row (Blender Y=0..h): side (left), closeup (right)
    blit(imgs[0], 0, h)
    blit(imgs[1], w, h)
    blit(imgs[2], 0, 0)
    blit(imgs[3], w, 0)

    sheet.pixels.foreach_set(dst)
    sheet.filepath_raw = out_png
    sheet.file_format = "PNG"
    sheet.save()
    for p in tmp_paths:
        try:
            os.remove(p)
        except OSError:
            pass
    print(f"[RENDER] Saved 2x2 contact sheet: {out_png} ({w*2}x{h*2})")


if __name__ == "__main__":
    main()
