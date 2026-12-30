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

    # If alternate hairstyles are embedded in driver_full.glb, show only default 'Hair_short-crop' in QA render!
    for o in bpy.context.scene.objects:
        if o.type == "MESH" and o.name.startswith("Hair_") and o.name != "Hair_short-crop":
            o.hide_render = True
            o.hide_viewport = True

    # If a Hero animation exists, jump to frame 1 so Cycles renders the hero standing pose!
    if bpy.data.actions:
        bpy.context.scene.frame_set(1)
        bpy.context.view_layer.update()

    # Helper using evaluated depsgraph so posed skeletal meshes give exact world bounds!
    def eval_bounds(objs):
        dg = bpy.context.evaluated_depsgraph_get()
        mn = Vector((1e9, 1e9, 1e9))
        mx = Vector((-1e9, -1e9, -1e9))
        for o in objs:
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            if me and len(me.vertices) > 0:
                mw = ev.matrix_world
                for v in me.vertices:
                    p = mw @ v.co
                    mn.x = min(mn.x, p.x); mn.y = min(mn.y, p.y); mn.z = min(mn.z, p.z)
                    mx.x = max(mx.x, p.x); mx.y = max(mx.y, p.y); mx.z = max(mx.z, p.z)
                ev.to_mesh_clear()
        return mn, mx

    visible_driver = [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.hide_render]
    bmin_d, bmax_d = eval_bounds(visible_driver)
    # Shift driver root cleanly so soles rest dead-flush on Z = 0.0 studio floor!
    roots = [o for o in bpy.context.scene.objects if o.parent is None]
    for r in roots:
        r.location.z -= bmin_d.z
    bpy.context.view_layer.update()

    # Optional: if helmet sits alongside driver GLB, preview it nestled cleanly at the driver's cradle!
    if len(argv) >= 4 and os.path.isfile(argv[3]):
        import json
        try:
            sockets_path = os.path.join(os.path.dirname(os.path.abspath(glb_path)), "driver_sockets.json")
            if os.path.isfile(sockets_path):
                with open(sockets_path, "r", encoding="utf-8") as fh:
                    sock = json.load(fh)["helmetCradle"]
                hx, hy, hz = sock["x"], -sock["z"], sock["y"]
                before = set(bpy.context.scene.objects)
                bpy.ops.import_scene.gltf(filepath=argv[3])
                new_objs = [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"]
                # Bright motorsport satin-crimson/white preview shell ONLY in QA sheet so clearance pops clearly
                pmat = bpy.data.materials.new("PreviewHelmetMat")
                pmat.use_nodes = True
                pbsdf = pmat.node_tree.nodes.get("Principled BSDF")
                pbsdf.inputs["Base Color"].default_value = (0.86, 0.14, 0.16, 1.0)
                pbsdf.inputs["Roughness"].default_value = 0.22
                pbsdf.inputs["Metallic"].default_value = 0.35
                if "Coat Weight" in pbsdf.inputs:
                    pbsdf.inputs["Coat Weight"].default_value = 1.0
                for ho in new_objs:
                    ho.location = Vector((hx, hy, hz - 0.1375))
                    # Visor angled boldly outward-forward toward viewer
                    ho.rotation_euler = (0.04, -0.06, -0.35)
                    ho.data.materials.clear()
                    ho.data.materials.append(pmat)
                print(f"[RENDER] Mounted QA helmet at ({hx:.3f}, {hy:.3f}, {hz:.3f})")
        except Exception as exc:
            print(f"[RENDER] Could not preview held helmet: {exc}")

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.hide_render]
    bpy.context.view_layer.update()
    bmin, bmax = eval_bounds(meshes)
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
    head_focus = center + Vector((0.0, 0.0, size.z * (0.375 if tall else 0.06)))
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
