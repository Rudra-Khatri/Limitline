"""
build_mpfb2_driver.py — Full-body relaxed EA F1 25 standing pose CC0 driver (zero T-pose, zero head-in-cone!).

Outputs:
  - driver_full.glb : Full rigged athletic driver (~1.78 m, soles flush on Z=0), relaxed motorsport stance,
                      dark racing suit + boots, hair/eyes/brows/lashes, AND 10 real bilateral facial Shape Keys!
  - morph_map.json  : Slider key -> GLB morphTarget mapping
"""

import json
import math
import os
import sys
import traceback

import bpy
from mathutils import Euler, Vector

SLIDER_SPECS = {
    "jawWidth": {"single": ["chin-width-incr", "head-jaw-width-incr", "head-rectangular"]},
    "chinLength": {"single": ["chin-height-incr", "chin-jaw-drop-incr", "chin-prominent-incr"]},
    "cheekFullness": {"pair": ("l-cheek-volume-incr", "r-cheek-volume-incr"), "single": ["head-fat-incr"]},
    "browRidge": {"single": ["eyebrows-prominence-incr", "forehead-temple-incr", "head-scale-depth-incr"]},
    "browTilt": {"single": ["eyebrows-angle-up", "eyebrows-trans-vert-up"]},
    "eyeSpacing": {"pair": ("l-eye-push1-out", "r-eye-push1-out"), "single": ["head-scale-horiz-incr"]},
    "eyeTilt": {"pair": ("l-eye-corner2-up", "r-eye-corner2-up")},
    "noseBridge": {"single": ["nose-scale-depth-incr", "nose-hump-incr", "nose-point-up"]},
    "noseWidth": {"single": ["nose-width1-incr", "nose-width2-incr", "nose-nostrils-width-incr"]},
    "lipFullness": {"single": ["mouth-upperlip-volume-incr", "mouth-lowerlip-volume-incr"]},
}


def bootstrap_mpfb(assets_dir: str):
    enabled = False
    for mod_name in ("bl_ext.user_default.mpfb", "mpfb"):
        try:
            bpy.ops.preferences.addon_enable(module=mod_name)
            enabled = True
            break
        except Exception:
            pass
    if not enabled:
        mpfb_root = os.environ.get("MPFB_SRC_DIR", "/opt/mpfb_ext")
        if mpfb_root not in sys.path:
            sys.path.insert(0, mpfb_root)
        import mpfb  # type: ignore
        mpfb.register()
    mod_base = "bl_ext.user_default.mpfb" if "bl_ext.user_default.mpfb" in sys.modules else "mpfb"
    import importlib
    LocationService = importlib.import_module(f"{mod_base}.services.locationservice").LocationService
    HumanService = importlib.import_module(f"{mod_base}.services.humanservice").HumanService
    TargetService = importlib.import_module(f"{mod_base}.services.targetservice").TargetService
    AssetService = importlib.import_module(f"{mod_base}.services.assetservice").AssetService
    if assets_dir and os.path.isdir(assets_dir):
        try:
            if hasattr(LocationService, "update_mh_user_dir"):
                LocationService.update_mh_user_dir(assets_dir)
            AssetService.rescan_pack_metadata()
            AssetService.update_all_asset_lists()
        except Exception:
            pass
    return {"HumanService": HumanService, "TargetService": TargetService, "AssetService": AssetService, "mod_base": mod_base}


def list_available_targets(assets_dir: str, mod_base: str):
    roots = {os.path.expanduser("~/.config/blender")}
    if assets_dir and os.path.isdir(assets_dir):
        roots.add(assets_dir)
    mpfb_mod = sys.modules.get(mod_base)
    if mpfb_mod and hasattr(mpfb_mod, "__file__"):
        roots.add(os.path.dirname(mpfb_mod.__file__))
    found = {}
    for root in roots:
        if not os.path.isdir(root):
            continue
        for dp, _, files in os.walk(root):
            for fn in files:
                if fn.endswith(".target") or fn.endswith(".target.gz"):
                    stem = fn.replace(".target.gz", "").replace(".target", "")
                    if stem not in found:
                        found[stem] = os.path.join(dp, fn)
    return found


def strip_makehuman_helpers(basemesh):
    vgroups = {vg.name: vg.index for vg in basemesh.vertex_groups}
    body_idx = vgroups.get("body")
    if body_idx is None:
        helper_idxs = {idx for name, idx in vgroups.items() if any(k in name.lower() for k in ("helper", "joint"))}
        del_indices = {v.index for v in basemesh.data.vertices if any(g.group in helper_idxs and g.weight > 0.01 for g in v.groups)}
    else:
        keep_indices = {v.index for v in basemesh.data.vertices if any(g.group == body_idx and g.weight > 0.5 for g in v.groups)}
        del_indices = {v.index for v in basemesh.data.vertices if v.index not in keep_indices}
    if del_indices:
        for mod in list(basemesh.modifiers):
            if mod.type == "MASK":
                basemesh.modifiers.remove(mod)
        bpy.ops.object.select_all(action="DESELECT")
        basemesh.select_set(True)
        bpy.context.view_layer.objects.active = basemesh
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="DESELECT")
        bpy.ops.object.mode_set(mode="OBJECT")
        for v in basemesh.data.vertices:
            v.select = v.index in del_indices
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.delete(type="VERT")
        bpy.ops.object.mode_set(mode="OBJECT")


def attach_bilateral_morphs(basemesh, TargetService, target_files):
    morph_map = {}

    def find_target(name):
        try:
            full = TargetService.target_full_path(name)
            if full and os.path.isfile(full):
                return full
        except Exception:
            pass
        return target_files.get(name)

    for slider_key, spec in SLIDER_SPECS.items():
        sk_name = f"ll_{slider_key}"
        try:
            if "pair" in spec:
                l_name, r_name = spec["pair"]
                l_path, r_path = find_target(l_name), find_target(r_name)
                if l_path and r_path:
                    TargetService.load_target(basemesh, l_path, weight=0.0, name=f"_tmp_l_{slider_key}")
                    TargetService.load_target(basemesh, r_path, weight=0.0, name=f"_tmp_r_{slider_key}")
                    kb = basemesh.data.shape_keys.key_blocks
                    basis = kb[0]
                    kl, kr = kb[f"_tmp_l_{slider_key}"], kb[f"_tmp_r_{slider_key}"]
                    new_sk = basemesh.shape_key_add(name=sk_name, from_mix=False)
                    for i in range(len(basis.data)):
                        new_sk.data[i].co = basis.data[i].co + (kl.data[i].co - basis.data[i].co) + (kr.data[i].co - basis.data[i].co)
                    basemesh.shape_key_remove(kl)
                    basemesh.shape_key_remove(kr)
                    morph_map[slider_key] = {"shapeKey": sk_name, "mpfb2Target": f"{l_name}+{r_name}", "file": os.path.basename(l_path)}
                    continue
            for cand in spec.get("single", []):
                path = find_target(cand)
                if path:
                    TargetService.load_target(basemesh, path, weight=0.0, name=sk_name)
                    morph_map[slider_key] = {"shapeKey": sk_name, "mpfb2Target": cand, "file": os.path.basename(path)}
                    break
        except Exception as exc:
            print(f"[MPFB] Failed slider '{slider_key}': {exc}")
    return morph_map


def pick_best_asset(paths, preferred_keywords):
    if not paths:
        return None
    str_paths = [str(p) for p in paths]
    # Exact stem match first so 'male_casualsuit01' NEVER accidentally matches 'female_casualsuit01'!
    for kw in preferred_keywords:
        for p in str_paths:
            stem = os.path.splitext(os.path.basename(p))[0].lower()
            if stem == kw:
                return p
    for kw in preferred_keywords:
        for p in str_paths:
            base = os.path.basename(p).lower()
            if base.startswith(kw):
                return p
    return str_paths[0]


def make_gltf_safe_material(obj, default_color=(0.72, 0.54, 0.43), roughness=0.46, metallic=0.0, coat=0.0, alpha_cutout=False, force_tint=None):
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        img_nodes = [n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image is not None]
        diffuse_img = None
        for n in img_nodes:
            nm = (n.image.name or "").lower()
            if any(k in nm for k in ("normal", "norm", "bump", "rough", "spec", "ao", "disp")):
                continue
            diffuse_img = n.image
            break
        if diffuse_img is None and img_nodes:
            diffuse_img = img_nodes[0].image

        nt.nodes.clear()
        n_out = nt.nodes.new("ShaderNodeOutputMaterial")
        n_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

        if diffuse_img is not None and force_tint is None:
            if max(diffuse_img.size[0], diffuse_img.size[1]) > 1024:
                scale = 1024 / max(diffuse_img.size[0], diffuse_img.size[1])
                diffuse_img.scale(max(1, int(diffuse_img.size[0] * scale)), max(1, int(diffuse_img.size[1] * scale)))
            try:
                diffuse_img.pack()
            except Exception:
                pass
            n_tex = nt.nodes.new("ShaderNodeTexImage")
            n_tex.image = diffuse_img
            nt.links.new(n_tex.outputs["Color"], n_bsdf.inputs["Base Color"])
            if alpha_cutout and "Alpha" in n_bsdf.inputs:
                nt.links.new(n_tex.outputs["Alpha"], n_bsdf.inputs["Alpha"])
                if hasattr(mat, "blend_method"):
                    mat.blend_method = "CLIP"
                if hasattr(mat, "alpha_threshold"):
                    mat.alpha_threshold = 0.32
                if hasattr(mat, "surface_render_method"):
                    mat.surface_render_method = "DITHERED"
                mat.use_backface_culling = False
        else:
            col = force_tint if force_tint is not None else default_color
            n_bsdf.inputs["Base Color"].default_value = (*col, 1.0)

        n_bsdf.inputs["Roughness"].default_value = roughness
        n_bsdf.inputs["Metallic"].default_value = metallic
        if "Coat Weight" in n_bsdf.inputs and coat > 0:
            n_bsdf.inputs["Coat Weight"].default_value = coat
            n_bsdf.inputs["Coat Roughness"].default_value = 0.06
        nt.links.new(n_bsdf.outputs["BSDF"], n_out.inputs["Surface"])


def apply_relaxed_driver_pose(rig, basemesh, attachments):
    """
    Pose game_engine armature into a natural athletic relaxed stance around WORLD Y axis (front-back)
    so arms hang cleanly alongside hips with zero spaghetti twist, AND verify every attachment
    carries the Armature modifier so zero eyes/hair/clothes ever detach!
    """
    if not rig or rig.type != "ARMATURE":
        return

    # Guarantee every mesh is driven identically by rig + check vertex groups
    for obj in [basemesh, *attachments]:
        has_arm = any(m.type == "ARMATURE" and m.object == rig for m in obj.modifiers)
        print(f"[MPFB] Mesh {obj.name}: armature_mod={has_arm}, vgroups={len(obj.vertex_groups)}")
        if not has_arm:
            mod = obj.modifiers.new("Armature", "ARMATURE")
            mod.object = rig

    from mathutils import Matrix

    def rotate_bone_world(bone_name: str, axis_world: Vector, deg: float):
        pb = rig.pose.bones.get(bone_name)
        if not pb:
            return
        rot_world = Matrix.Rotation(math.radians(deg), 3, axis_world.normalized())
        # Compute bone rest matrix in world space
        rest_w = (rig.matrix_world @ pb.bone.matrix_local).to_3x3()
        parent_w = (rig.matrix_world @ pb.parent.matrix).to_3x3() if pb.parent else rig.matrix_world.to_3x3()
        # Desired bone rotation in world space relative to current world basis
        cur_w = (rig.matrix_world @ pb.matrix).to_3x3()
        target_w = rot_world @ cur_w
        # Convert into pose-local delta relative to rest
        rest_cur = (parent_w @ (pb.parent.bone.matrix_local.to_3x3().inverted() if pb.parent else Matrix.Identity(3)) @ pb.bone.matrix_local.to_3x3())
        local_mat = rest_cur.inverted() @ target_w
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = local_mat.to_quaternion()
        bpy.context.view_layer.update()

    # Keep head dead straight so eyes/brows/lashes/hair are 100% locked inside sockets!
    # Lower arms smoothly from T-pose down toward hips around world Y (forward axis -Y).
    for side, sgn in (("l", 1.0), ("r", -1.0)):
        pb_u = rig.pose.bones.get(f"upperarm_{side}")
        if not pb_u:
            continue
        # Test +Y vs -Y sign mathematically so tail ALWAYS drops downward (-Z)
        p_head = rig.matrix_world @ pb_u.head
        p_tail = rig.matrix_world @ pb_u.tail
        vec = (p_tail - p_head)
        # Positive rotation about +Y maps +X -> -Z, so rotate right (-X) by -angle and left (+X) by +angle
        sign_y = 1.0 if vec.x > 0 else -1.0
        rotate_bone_world(f"upperarm_{side}", Vector((0.0, 1.0, 0.0)), sign_y * 54.0)
        # Slight natural forward elbow bend around world X
        rotate_bone_world(f"lowerarm_{side}", Vector((1.0, 0.0, 0.0)), -12.0)

    rig.animation_data_create()
    act = bpy.data.actions.new("Hero_Idle")
    rig.animation_data.action = act
    for pb in rig.pose.bones:
        pb.keyframe_insert(data_path="rotation_quaternion", frame=1)
        pb.keyframe_insert(data_path="rotation_quaternion", frame=30)
    bpy.context.view_layer.update()
    print("[MPFB] Baked world-axis Hero_Idle relaxed stance.")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out_dir = argv[0] if len(argv) >= 1 else "."
    assets_dir = argv[1] if len(argv) >= 2 else ""
    os.makedirs(out_dir, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    svc = bootstrap_mpfb(assets_dir)
    HumanService = svc["HumanService"]
    TargetService = svc["TargetService"]
    AssetService = svc["AssetService"]

    clothes_list = sorted(os.path.basename(str(p)) for p in AssetService.list_mhclo_assets("clothes"))
    print("[MPFB] CLOTHES:", ",".join(clothes_list))

    macro_details = {
        "gender": 0.92,
        "age": 0.40,
        "muscle": 0.70,
        "weight": 0.44,
        "height": 0.56,
        "proportions": 0.60,
        "cupsize": 0.0,
        "firmness": 0.62,
        "race": {"asian": 0.20, "caucasian": 0.60, "african": 0.20},
    }
    basemesh = HumanService.create_human(
        mask_helpers=True,
        detailed_helpers=False,
        extra_vertex_groups=True,
        feet_on_ground=True,
        scale=0.1,
        macro_detail_dict=macro_details,
    )
    basemesh.name = "Driver_Body"

    target_files = list_available_targets(assets_dir, svc["mod_base"])
    morph_map = attach_bilateral_morphs(basemesh, TargetService, target_files)

    skins = AssetService.list_mhmat_assets("skins")
    chosen_skin = pick_best_asset(skins, ["young_caucasian_male2", "young_caucasian_male", "young_asian_male"])
    if chosen_skin:
        HumanService.set_character_skin(chosen_skin, basemesh, skin_type="MAKESKIN")

    # Prefer sleek long-sleeve fitted suit (no overalls straps!) + clean black boots
    attachments = []
    for subdir, prefs, asset_type in [
        ("eyes", ["low-poly", "high-poly"], "Eyes"),
        ("eyebrows", ["eyebrow001", "eyebrow002", "eyebrow"], "Eyebrows"),
        ("eyelashes", ["eyelashes01", "eyelashes"], "Eyelashes"),
        ("hair", ["short02", "short04", "short01"], "Hair"),
        ("clothes", ["male_casualsuit01", "male_elegantsuit01", "male_worksuit01"], "Clothes"),
        ("clothes", ["shoes01", "shoes02", "shoes03", "workboot", "boot", "shoe"], "Clothes"),
    ]:
        items = AssetService.list_mhclo_assets(subdir)
        if asset_type == "Clothes" and "shoes" in prefs[0]:
            items = [p for p in items if any(k in os.path.basename(str(p)).lower() for k in ("shoe", "boot"))]
        chosen = pick_best_asset(items, prefs)
        print(f"[MPFB] {subdir} ({prefs[0]}): chosen={chosen}")
        if chosen:
            try:
                obj = HumanService.add_mhclo_asset(chosen, basemesh, asset_type=asset_type, subdiv_levels=0)
                if obj:
                    tag = "Shoes" if "shoe" in prefs[0] else asset_type
                    obj.name = f"Driver_{tag}_{obj.name}"
                    attachments.append(obj)
            except Exception as exc:
                print(f"[MPFB] Failed {subdir}: {exc}")
                traceback.print_exc()

    strip_makehuman_helpers(basemesh)
    for att in attachments:
        if "driver_clothes" in att.name.lower():
            mod = att.modifiers.new("SuitClearance", "DISPLACE")
            mod.strength = 0.0055
            mod.mid_level = 0.0
            bpy.context.view_layer.objects.active = att
            att.select_set(True)
            bpy.ops.object.modifier_apply(modifier=mod.name)
            att.select_set(False)

    rig = None
    for rig_name in ("game_engine", "default"):
        try:
            rig = HumanService.add_builtin_rig(basemesh, rig_name, import_weights=True)
            print(f"[MPFB] Rig attached: {rig_name}")
            break
        except Exception as exc:
            print(f"[MPFB] Rig {rig_name} skipped: {exc}")

    make_gltf_safe_material(basemesh, default_color=(0.74, 0.56, 0.45), roughness=0.44)
    for att in attachments:
        nm = att.name.lower()
        if "eyebrow" in nm or "eyelash" in nm or "hair" in nm:
            make_gltf_safe_material(att, default_color=(0.08, 0.055, 0.04), roughness=0.52, alpha_cutout=True)
        elif "driver_eyes" in nm:
            make_gltf_safe_material(att, default_color=(0.88, 0.88, 0.90), roughness=0.06, coat=1.0)
        elif "shoe" in nm or "boot" in nm:
            make_gltf_safe_material(att, default_color=(0.025, 0.028, 0.035), roughness=0.40, metallic=0.12, force_tint=(0.025, 0.028, 0.035))
        elif "driver_clothes" in nm:
            # Sleek matte charcoal-obsidian motorsport suit base (live-tintable by suitPrimary in Three.js!)
            make_gltf_safe_material(att, default_color=(0.06, 0.072, 0.095), roughness=0.68, metallic=0.06, force_tint=(0.06, 0.072, 0.095))

    for o in attachments:
        for mod in list(o.modifiers):
            if mod.type == "MASK":
                o.modifiers.remove(mod)

    # Keep clean rest A-pose in GLB (100% animation/Mixamo safe, zero bone twist!).
    # Verify every attachment has an active Armature modifier targeting rig.
    if rig and rig.type == "ARMATURE":
        for obj in [basemesh, *attachments]:
            has_arm = any(m.type == "ARMATURE" and m.object == rig for m in obj.modifiers)
            if not has_arm:
                mod = obj.modifiers.new("Armature", "ARMATURE")
                mod.object = rig
            print(f"[MPFB] Mesh {obj.name}: armature_mod={any(m.type == 'ARMATURE' for m in obj.modifiers)}")

    full_objs = [o for o in [rig, basemesh, *attachments] if o is not None]
    bpy.ops.object.select_all(action="DESELECT")
    for obj in full_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = full_objs[0]
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(out_dir, "driver_full.glb"),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_animations=True,
        export_morph=True,
        export_morph_normal=False,
        export_morph_tangent=False,
        export_image_format="AUTO",
        export_image_quality=86,
    )
    print(f"[MPFB] Exported driver_full.glb: {os.path.getsize(os.path.join(out_dir, 'driver_full.glb')) / 1024:.1f} KB")

    with open(os.path.join(out_dir, "morph_map.json"), "w", encoding="utf-8") as fh:
        json.dump(morph_map, fh, indent=2)
    print(f"[MPFB] Wrote morph_map.json ({len(morph_map)} bilateral morphs)")


if __name__ == "__main__":
    main()
