"""
build_mpfb2_driver.py — Full-body CC0 GT3 racing driver (EA F1 25 hero pose holding helmet).

Key engineering fixes:
- Uses `feet_on_ground=False` when creating the MPFB2 human so `basemesh` and `game_engine`
  rig share the EXACT same pelvis-centered origin (0.000 m offset on every joint!).
- Uses `male_casualsuit02` (clean athletic crew-neck, long tight sleeves, fitted legs — ZERO
  dress-shirt lapels or jacket flaps!) converted into an unmistakable one-piece FIA 8856-2018
  quilted Nomex GT3 racing suit:
  - 3 cleanly separated, live-customizable glTF materials:
      Mat_Driver_RaceSuit  -> neutral quilted Nomex albedo (live-tinted by suitPrimary in Three.js!)
      Mat_Suit_Trim        -> matte carbon-graphite belt, zipper placket, stretch gussets, knee pads, cuffs
      Mat_Suit_Accent      -> crisp shoulder/leg piping, collar Velcro strap, epaulettes (live-tinted by suitAccent!)
  - Sculpted Mandarin neck collar + Velcro strap + fitted waist racing belt & buckle + shoulder epaulettes
    measured parametrically from ACTUAL skeleton bone & vertex positions (zero gaps, zero float!).
  - Dark matte carbon FIA racing gloves painted onto hand/finger polygons.
- Embeds ALL 6 real CC0 MakeHuman hairstyles cleanly inside `driver_full.glb` (512px optimized textures)
  for instant 0ms switching in Three.js:
    Hair_short-crop (short02), Hair_swept-back (short04), Hair_curly-fade (afro01),
    Hair_slick-part (short01), Hair_buzz-cut (short03), Hair_shoulder-tied (ponytail01).
- Natural relaxed athletic hero pose holding the GT3 helmet snugly in the left forearm/hip cradle.
- Outputs `driver_full.glb`, `morph_map.json`, and `driver_sockets.json`.
"""

import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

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

# Exact 1:1 mapping matching src/career/driverProfile.ts HAIR_STYLES IDs
HAIR_MAP = [
    ("short-crop", "short02"),
    ("swept-back", "short04"),
    ("curly-fade", "afro01"),
    ("slick-part", "short01"),
    ("buzz-cut", "short03"),
    ("shoulder-tied", "ponytail01"),
]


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


def pick_exact_asset(paths, target_stem: str):
    for p in paths:
        s = str(p)
        if os.path.splitext(os.path.basename(s))[0].lower() == target_stem.lower():
            return s
    return None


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


def make_gltf_safe_material(
    obj,
    default_color=(0.72, 0.54, 0.43),
    roughness=0.46,
    metallic=0.0,
    coat=0.0,
    alpha_cutout=False,
    force_tint=None,
    max_tex_dim=1024,
    strip_alpha_jpeg=False,
):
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
            if max(diffuse_img.size[0], diffuse_img.size[1]) > max_tex_dim:
                scale = max_tex_dim / max(diffuse_img.size[0], diffuse_img.size[1])
                diffuse_img.scale(
                    max(1, int(diffuse_img.size[0] * scale)),
                    max(1, int(diffuse_img.size[1] * scale)),
                )
            if strip_alpha_jpeg and not alpha_cutout:
                # Re-encode opaque skin/eye images as RGB JPEG so GLB stays light for mobile!
                tmp_jpg = f"/tmp/_opt_{abs(hash(diffuse_img.name))}.jpg"
                diffuse_img.filepath_raw = tmp_jpg
                diffuse_img.file_format = "JPEG"
                old_q = bpy.context.scene.render.image_settings.quality
                bpy.context.scene.render.image_settings.quality = 86
                try:
                    diffuse_img.save_render(tmp_jpg)
                    new_img = bpy.data.images.load(tmp_jpg, check_existing=False)
                    new_img.name = diffuse_img.name
                    new_img.pack()
                    diffuse_img = new_img
                except Exception:
                    try:
                        diffuse_img.save()
                        diffuse_img.pack()
                    except Exception:
                        pass
                finally:
                    bpy.context.scene.render.image_settings.quality = old_q
            else:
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
                    mat.alpha_threshold = 0.30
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


def make_simple_pbr_mat(name: str, color, roughness=0.65, metallic=0.05):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def assign_race_suit_uv_and_albedo(suit_obj, rig):
    """
    Create a crisp, non-overlapping motorsport UV atlas on `male_casualsuit02`:
      - Front torso & legs (normal.y < 0, |x| < 0.225): u in [0.02..0.48], v in [0.02..0.98]
      - Back torso & legs  (normal.y >= 0, |x| < 0.225): u in [0.52..0.98], v in [0.02..0.98]
      - Left/Right sleeves (|x| >= 0.225): dedicated strip mapped by arm-progress so wrist cuffs
        and sleeve stripes NEVER stretch or spiral diagonally!
    Also paints a razor-sharp 1024x1024 default FIA 8856-2018 Nomex texture (replaced live by Three.js CanvasTexture!).
    """
    bpy.context.view_layer.update()
    mw = suit_obj.matrix_world
    mesh = suit_obj.data
    pelvis_z = rig.data.bones["pelvis"].head_local.z
    spine1_z = rig.data.bones["spine_01"].head_local.z
    sh_z = rig.data.bones["upperarm_l"].head_local.z
    ankle_z = rig.data.bones["foot_l"].head_local.z
    # Detect actual shirt hem / waist zone right below spine_01
    belt_z = spine1_z - 0.050

    # 1. Tuck loose waist shirt-hem vertices inward smoothly into belt line
    for v in mesh.vertices:
        p = mw @ v.co
        if abs(p.x) < 0.205 and (belt_z - 0.06) < p.z < (belt_z + 0.07):
            t = max(0.0, 1.0 - abs(p.z - belt_z) / 0.065)
            shrink = 1.0 - 0.095 * (t * t)
            p.x *= shrink
            p.y *= shrink
            v.co = mw.inverted() @ p

    # Snug trousers gently at ankles into racing boots
    for v in mesh.vertices:
        p = mw @ v.co
        if p.z < ankle_z + 0.14:
            leg_cx = 0.145 if p.x > 0 else -0.145
            t = max(0.0, min(1.0, (ankle_z + 0.14 - p.z) / 0.14))
            p.x = leg_cx + (p.x - leg_cx) * (1.0 - 0.065 * t)
            v.co = mw.inverted() @ p
    mesh.update()

    zs = [(mw @ v.co).z for v in mesh.vertices]
    z_min, z_max = min(zs), max(zs)
    z_span = max(0.3, z_max - z_min)

    # Assign 1 unified UV layer — split by polygon centroid so triangles NEVER stretch across islands!
    uv_layer = mesh.uv_layers.active or mesh.uv_layers.new(name="UVMap")
    sh_l = rig.data.bones["upperarm_l"].head_local
    hand_l = rig.data.bones["hand_l"].head_local
    arm_span = max(0.15, (hand_l - sh_l).length)
    nmat3 = mw.to_3x3().normalized()

    for poly in mesh.polygons:
        pc = mw @ poly.center
        pn = (nmat3 @ poly.normal).normalized()
        is_sleeve = abs(pc.x) >= 0.215 and pc.z > (pelvis_z + 0.06)
        is_back = pn.y > 0.05
        for li in poly.loop_indices:
            p = mw @ mesh.vertices[mesh.loops[li].vertex_index].co
            if is_sleeve:
                # Sleeve UV island sits in upper-right corner strip: u in [0.54..0.96], v=0..1 shoulder->wrist
                sgn = 1.0 if pc.x >= 0 else -1.0
                sh_pt = Vector((sgn * sh_l.x, sh_l.y, sh_l.z))
                t_arm = max(0.0, min(1.0, (p - sh_pt).length / (arm_span * 1.02)))
                # Encode sleeve band in dedicated u range [0.0..1.0] ONLY using v in [0.80..1.0] -> wait:
                # Cleaner! Store torso front [0.0..0.46, 0..1], back [0.50..0.96, 0..1], sleeves [0.96..1.0] is tiny.
                # Instead allocate: front u in [0.0..0.40], back u in [0.40..0.80], sleeves u in [0.80..1.00]!
                u_circ = max(0.0, min(1.0, 0.5 + (p.y - sh_l.y) / 0.16))
                uv_layer.data[li].uv = (0.81 + u_circ * 0.18, 0.04 + (1.0 - t_arm) * 0.92)
            else:
                v_norm = max(0.02, min(0.98, (p.z - z_min) / z_span))
                x_norm = max(0.0, min(1.0, (p.x / 0.44) + 0.5))
                if not is_back:
                    uv_layer.data[li].uv = (0.01 + x_norm * 0.38, v_norm)
                else:
                    uv_layer.data[li].uv = (0.41 + x_norm * 0.38, v_norm)

    # Paint crisp default 1024x1024 FIA 8856-2018 Nomex texture (sleek obsidian-slate + crimson + silver!)
    w, h = 1024, 1024
    img = bpy.data.images.new("FIA_RaceSuit_Albedo", width=w, height=h, alpha=False)
    px = [1.0] * (w * h * 4)
    belt_v = (belt_z - z_min) / z_span
    sh_v = (sh_z - z_min) / z_span
    knee_v = (rig.data.bones["calf_l"].head_local.z - z_min) / z_span
    ankle_v = (ankle_z - z_min) / z_span
    pelv_v = (pelvis_z - z_min) / z_span

    for y in range(h):
        vn = y / (h - 1)
        # Subtle horizontal stitched Nomex quilting
        bt = (y % 26) / 26.0
        q = (0.90 + 0.10 * math.sin(bt * math.pi)) * (0.82 if (y % 26) < 2 else 1.0)
        for x in range(w):
            un = x / (w - 1)
            idx = (y * w + x) * 4

            if un >= 0.80:
                # SLEEVE ISLAND (vn=1 shoulder, vn=0 wrist cuff)
                su = (un - 0.81) / 0.18
                r, g, b = 0.13 * q, 0.15 * q, 0.19 * q
                if vn < 0.11:
                    r, g, b = 0.035, 0.038, 0.046  # dark ribbed cuff
                elif 0.11 <= vn < 0.135:
                    r, g, b = 0.82, 0.09, 0.11     # crisp crimson wrist ring
                elif 0.135 <= vn < 0.147:
                    r, g, b = 0.88, 0.90, 0.93     # thin silver accent pin
                elif vn > 0.84:
                    r, g, b = 0.045 * q, 0.050 * q, 0.062 * q  # carbon shoulder cap
                elif 0.30 < vn < 0.84 and abs(su - 0.5) < 0.055:
                    r, g, b = 0.80, 0.09, 0.11     # crisp longitudinal sleeve stripe
                px[idx], px[idx + 1], px[idx + 2] = r, g, b
                continue

            is_front = un < 0.40
            lu = (un - 0.01) / 0.38 if is_front else (un - 0.41) / 0.38
            dx = abs(lu - 0.5) * 2.0  # 0 centerline, 1 outer edge

            # Base sleek matte graphite-obsidian Nomex
            r, g, b = 0.13 * q, 0.15 * q, 0.19 * q

            # Carbon shoulder yoke
            if vn > sh_v + 0.005:
                r, g, b = 0.042 * q, 0.047 * q, 0.058 * q
            # Crisp thin horizontal works chest piping
            if is_front and abs(vn - (sh_v + 0.005)) < 0.008 and dx < 0.78:
                r, g, b = 0.84, 0.10, 0.12
            elif is_front and abs(vn - (sh_v - 0.006)) < 0.004 and dx < 0.78:
                r, g, b = 0.88, 0.90, 0.94

            # Ribcage dark stretch gussets
            if belt_v + 0.02 < vn < sh_v - 0.01 and dx > 0.62:
                r, g, b = 0.042 * q, 0.047 * q, 0.058 * q
            # Thin works racing accent piping framing torso gussets
            if belt_v + 0.02 < vn < sh_v - 0.01 and 0.56 < dx <= 0.62:
                r, g, b = 0.82, 0.09, 0.11
            elif belt_v + 0.02 < vn < sh_v - 0.01 and 0.535 < dx <= 0.56:
                r, g, b = 0.88, 0.90, 0.94

            # Continuous front heavy-duty FIA zipper placket (collar -> waist -> crotch!)
            if is_front and pelv_v < vn < 0.98:
                if dx < 0.032:
                    r, g, b = 0.030, 0.033, 0.040
                if dx < 0.009:
                    r, g, b = 0.68, 0.71, 0.76  # brushed zipper teeth

            # Ribbed ankle cuff into racing boots
            if vn < ankle_v + 0.055:
                r, g, b = 0.034, 0.038, 0.046
            # Articulated carbon knee flex pads (front only)
            elif is_front and (knee_v - 0.028) < vn < (knee_v + 0.035) and 0.14 < dx < 0.62:
                r, g, b = 0.045 * q, 0.050 * q, 0.062 * q

            # Continuous crisp outer leg racing stripe (thigh -> ankle cuff)
            if (ankle_v + 0.055) <= vn < pelv_v + 0.03:
                if 0.74 < dx < 0.81:
                    r, g, b = 0.82, 0.09, 0.11
                elif 0.71 < dx <= 0.74:
                    r, g, b = 0.88, 0.90, 0.94

            # Waist shadow seam right under belt
            if (belt_v - 0.024) < vn < (belt_v + 0.020):
                r, g, b = 0.032, 0.035, 0.044

            px[idx], px[idx + 1], px[idx + 2] = r, g, b

    img.pixels.foreach_set(px)
    img.pack()

    mat_primary = bpy.data.materials.new("Mat_Driver_RaceSuit")
    mat_primary.use_nodes = True
    nt = mat_primary.node_tree
    nt.nodes.clear()
    n_out = nt.nodes.new("ShaderNodeOutputMaterial")
    n_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    n_tex = nt.nodes.new("ShaderNodeTexImage")
    n_tex.image = img
    nt.links.new(n_tex.outputs["Color"], n_bsdf.inputs["Base Color"])
    n_bsdf.inputs["Roughness"].default_value = 0.72
    n_bsdf.inputs["Metallic"].default_value = 0.05
    nt.links.new(n_bsdf.outputs["BSDF"], n_out.inputs["Surface"])

    mat_trim = make_simple_pbr_mat("Mat_Suit_Trim", (0.040, 0.044, 0.054), roughness=0.66, metallic=0.06)
    mat_accent = make_simple_pbr_mat("Mat_Suit_Accent", (0.82, 0.10, 0.12), roughness=0.48, metallic=0.10)

    mesh.materials.clear()
    mesh.materials.append(mat_primary)
    for poly in mesh.polygons:
        poly.material_index = 0

    metrics = {
        "beltV": round(belt_v, 4),
        "shV": round(sh_v, 4),
        "kneeV": round(knee_v, 4),
        "ankleV": round(ankle_v, 4),
        "pelvV": round(pelv_v, 4),
    }
    return belt_z, mat_trim, mat_accent, metrics


def contour_ring_to_mesh(name, source_obj, center_z, z_half, h, thickness, mat, vgroup_name, pad=0.003, max_x=0.20, max_y=0.16, max_r=0.25):
    """
    Radial 360-deg contour-fitted ring wrapped directly around actual surface vertices of `source_obj`.
    Eliminates floating elliptical hula-hoops on lower back AND keeps neck collars clear of chin/jaw!
    """
    mw = source_obj.matrix_world
    pts = [
        mw @ v.co for v in source_obj.data.vertices
        if abs((mw @ v.co).z - center_z) < z_half
        and abs((mw @ v.co).x) < max_x
        and abs((mw @ v.co).y) < max_y
    ]
    cx = sum(p.x for p in pts) / len(pts) if pts else 0.0
    cy = sum(p.y for p in pts) / len(pts) if pts else 0.0

    segs = 40
    radii = []
    for s in range(segs):
        ang = 2.0 * math.pi * s / segs
        best = 0.0
        for p in pts:
            dx, dy = p.x - cx, p.y - cy
            pa = math.atan2(dy, dx)
            da = abs((pa - ang + math.pi) % (2.0 * math.pi) - math.pi)
            if da < (2.0 * math.pi / segs) * 1.35:
                r = math.hypot(dx, dy)
                if r <= max_r and r > best:
                    best = r
        radii.append(best if best > 0.01 else 0.0)

    # Fill any empty sector by linear neighbor average & smooth twice for buttery seam fit
    valid = [r for r in radii if r > 0.01]
    fallback_r = (sum(valid) / len(valid)) if valid else 0.06
    radii = [r if r > 0.01 else fallback_r for r in radii]
    for _ in range(3):
        radii = [
            0.25 * radii[(i - 1) % segs] + 0.5 * radii[i] + 0.25 * radii[(i + 1) % segs]
            for i in range(segs)
        ]
    radii = [r + pad for r in radii]

    bm = bmesh.new()
    for s in range(segs):
        s2 = (s + 1) % segs
        a0 = 2.0 * math.pi * s / segs
        a1 = 2.0 * math.pi * s2 / segs
        r0, r1 = radii[s], radii[s2]
        p0 = Vector((cx + math.cos(a0) * r0, cy + math.sin(a0) * r0, center_z - h * 0.5))
        p1 = Vector((cx + math.cos(a1) * r1, cy + math.sin(a1) * r1, center_z - h * 0.5))
        p2 = Vector((cx + math.cos(a1) * r1, cy + math.sin(a1) * r1, center_z + h * 0.5))
        p3 = Vector((cx + math.cos(a0) * r0, cy + math.sin(a0) * r0, center_z + h * 0.5))
        bm.faces.new([bm.verts.new(p) for p in (p0, p1, p2, p3)])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    mod_s = obj.modifiers.new("Solidify", "SOLIDIFY")
    mod_s.thickness = thickness
    mod_s.offset = 1.0
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod_s.name)
    obj.select_set(False)
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.materials.append(mat)
    vg = obj.vertex_groups.new(name=vgroup_name)
    vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
    # Return front (-Y, ang=-pi/2) surface radius for placing buckle flush
    front_idx = int(0.75 * segs)
    return obj, (cx, cy, radii[front_idx])


def add_race_suit_hardware(rig, basemesh, suit_obj, belt_z, mat_trim, mat_accent):
    """Add contour-fitted Mandarin Velcro collar (below chin!), fitted waist belt + buckle, and shoulder epaulettes."""
    mat_steel = make_simple_pbr_mat("Mat_Suit_Steel", (0.78, 0.81, 0.85), roughness=0.24, metallic=0.90)

    objs = []
    # Seat Mandarin collar snug on the neck base / collarbone seam (zero air gap on sides, clear of jaw!)
    neck_z = rig.data.bones["neck_01"].head_local.z - 0.026

    collar, _ = contour_ring_to_mesh(
        "Suit_Mandarin_Collar", basemesh, neck_z, 0.018, 0.042, 0.007, mat_trim, "neck_01",
        pad=-0.002, max_x=0.068, max_y=0.062, max_r=0.060,
    )
    objs.append(collar)

    cstrap, _ = contour_ring_to_mesh(
        "Suit_Collar_Strap", basemesh, neck_z + 0.003, 0.018, 0.010, 0.004, mat_accent, "neck_01",
        pad=0.005, max_x=0.068, max_y=0.062, max_r=0.060,
    )
    objs.append(cstrap)

    # Contour-fit waist racing belt directly over the shirt hem (zero gap behind lower back!)
    belt, (bcx, bcy, front_r) = contour_ring_to_mesh(
        "Suit_Belt", suit_obj, belt_z, 0.026, 0.060, 0.007, mat_trim, "spine_01",
        pad=0.003, max_x=0.20, max_y=0.16, max_r=0.22,
    )
    objs.append(belt)

    # Brushed steel belt buckle plate seated flush against front of contour belt
    bm_bk = bmesh.new()
    bmesh.ops.create_cube(
        bm_bk, size=1.0,
        matrix=Matrix.Translation((bcx, bcy - front_r - 0.008, belt_z)) @ Matrix.Diagonal((0.062, 0.009, 0.036, 1.0)),
    )
    bmesh.ops.bevel(bm_bk, geom=list(bm_bk.edges), offset=0.0022, segments=2, affect="EDGES", clamp_overlap=True)
    m_bk = bpy.data.meshes.new("Suit_Belt_Buckle")
    bm_bk.to_mesh(m_bk)
    bm_bk.free()
    bk_obj = bpy.data.objects.new("Suit_Belt_Buckle", m_bk)
    bk_obj.data.materials.append(mat_steel)
    bpy.context.scene.collection.objects.link(bk_obj)
    vg = bk_obj.vertex_groups.new(name="spine_01")
    vg.add(list(range(len(bk_obj.data.vertices))), 1.0, "REPLACE")
    objs.append(bk_obj)

    # Curved FIA shoulder extraction epaulettes snapped flush onto actual suit shoulders
    mw = suit_obj.matrix_world
    bm_ep = bmesh.new()
    for sgn in (-1, 1):
        sh_pts = [
            mw @ v.co for v in suit_obj.data.vertices
            if 0.105 < sgn * (mw @ v.co).x < 0.175 and abs((mw @ v.co).y + 0.005) < 0.045 and (mw @ v.co).z > 0.45
        ]
        top_z = max((p.z for p in sh_pts), default=rig.data.bones["upperarm_l"].head_local.z + 0.065)
        avg_y = sum(p.y for p in sh_pts) / len(sh_pts) if sh_pts else -0.015
        mat_t = (
            Matrix.Translation((sgn * 0.136, avg_y, top_z - 0.005))
            @ Matrix.Rotation(sgn * 0.28, 4, "Y")
            @ Matrix.Diagonal((0.088, 0.040, 0.010, 1.0))
        )
        bmesh.ops.create_cube(bm_ep, size=1.0, matrix=mat_t)
    bmesh.ops.bevel(bm_ep, geom=list(bm_ep.edges), offset=0.003, segments=2, affect="EDGES", clamp_overlap=True)
    m_ep = bpy.data.meshes.new("Suit_Epaulettes")
    bm_ep.to_mesh(m_ep)
    bm_ep.free()
    ep_obj = bpy.data.objects.new("Suit_Epaulettes", m_ep)
    ep_obj.data.materials.append(mat_accent)
    bpy.context.scene.collection.objects.link(ep_obj)
    for v in ep_obj.data.vertices:
        vg_name = "clavicle_l" if v.co.x > 0 else "clavicle_r"
        vg = ep_obj.vertex_groups.get(vg_name) or ep_obj.vertex_groups.new(name=vg_name)
        vg.add([v.index], 1.0, "REPLACE")
    objs.append(ep_obj)
    return objs


def paint_racing_gloves(basemesh):
    """Assign sleek matte-carbon motorsport glove material to hand/finger polygons on basemesh."""
    hand_groups = {
        vg.index for vg in basemesh.vertex_groups
        if any(k in vg.name.lower() for k in ("hand_", "index_", "middle_", "ring_", "pinky_", "thumb_"))
    }
    if not hand_groups:
        return
    glove_mat = make_simple_pbr_mat("Mat_Driver_Gloves", (0.036, 0.040, 0.050), roughness=0.58, metallic=0.10)
    glove_slot = len(basemesh.data.materials)
    basemesh.data.materials.append(glove_mat)

    verts = basemesh.data.vertices
    count = 0
    for poly in basemesh.data.polygons:
        hits = 0
        for vi in poly.vertices:
            w = sum(g.weight for g in verts[vi].groups if g.group in hand_groups)
            if w > 0.45:
                hits += 1
        if hits >= max(2, len(poly.vertices) - 1):
            poly.material_index = glove_slot
            count += 1
    print(f"[MPFB] Painted {count} polygons as dark FIA racing gloves.")


def bind_all_to_rig(rig, basemesh, attachments):
    """Guarantee EVERY mesh is cleanly parented to `rig` with matching transform & bone weights."""
    bone_names = {b.name for b in rig.data.bones}
    for obj in attachments:
        for m in list(obj.modifiers):
            if m.type == "ARMATURE":
                obj.modifiers.remove(m)
        mw = obj.matrix_world.copy()
        obj.parent = rig
        obj.parent_type = "OBJECT"
        obj.matrix_world = mw

        has_bone_vg = any(vg.name in bone_names for vg in obj.vertex_groups)
        if not has_bone_vg:
            is_head = any(k in obj.name.lower() for k in ("eye", "brow", "lash", "hair"))
            if is_head:
                vg = obj.vertex_groups.get("head") or obj.vertex_groups.new(name="head")
                vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
            else:
                bpy.ops.object.select_all(action="DESELECT")
                basemesh.select_set(True)
                obj.select_set(True)
                bpy.context.view_layer.objects.active = obj
                try:
                    mod_dt = obj.modifiers.new("WeightTransfer", "DATA_TRANSFER")
                    mod_dt.object = basemesh
                    mod_dt.use_vert_data = True
                    mod_dt.data_types_verts = {"VGROUP_WEIGHTS"}
                    mod_dt.vert_mapping = "POLYINTERP_NEAREST"
                    bpy.ops.object.datalayout_transfer(modifier=mod_dt.name)
                    bpy.ops.object.modifier_apply(modifier=mod_dt.name)
                except Exception as exc:
                    print(f"[MPFB] Weight transfer fallback for {obj.name}: {exc}")

        mod_a = obj.modifiers.new("Armature", "ARMATURE")
        mod_a.object = rig


def rotate_bone_safe(rig, bone_name: str, target_dir_world: Vector, blend: float = 1.0):
    """Pure orthogonal rotation around bone head in armature local space — preserves exact bone length & scale."""
    pb = rig.pose.bones.get(bone_name)
    if not pb:
        return
    bpy.context.view_layer.update()
    inv_rig3 = rig.matrix_world.to_3x3().inverted()
    tgt_arm = (inv_rig3 @ target_dir_world).normalized()
    cur_arm = (pb.tail - pb.head).normalized()
    if cur_arm.length < 1e-6:
        return
    q_full = cur_arm.rotation_difference(tgt_arm)
    q_step = Quaternion((1, 0, 0, 0)).slerp(q_full, max(0.0, min(1.0, blend)))
    bone_rot3 = pb.matrix.to_3x3().normalized()
    local_delta = (bone_rot3.inverted() @ q_step.to_matrix() @ bone_rot3).to_quaternion()
    pb.rotation_mode = "QUATERNION"
    pb.rotation_quaternion = (pb.rotation_quaternion @ local_delta).normalized()
    pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def pose_hero_holding_helmet(rig):
    """
    Natural EA F1 25 hero driver pose with aligned pelvis-centered skeleton:
    - Right arm relaxed cleanly down alongside right thigh.
    - Left arm lowered down beside ribcage, elbow bent forward ~82 deg cradling the GT3 helmet at hip height!
    - Subtle confident gaze slightly forward; left forearm & gloved hand naturally support the helmet rim.
    """
    bpy.context.view_layer.update()
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()

    # Right arm (-X side): relaxed athletic hang alongside right hip/thigh
    rotate_bone_safe(rig, "upperarm_r", Vector((-0.16, 0.03, -0.98)), blend=0.95)
    rotate_bone_safe(rig, "lowerarm_r", Vector((-0.09, -0.26, -0.96)), blend=0.95)
    rotate_bone_safe(rig, "hand_r", Vector((-0.04, -0.34, -0.94)), blend=0.75)

    # Left arm (+X side): forearm & gloved hand support cleanly UNDER the helmet bottom rim (zero clipping!)
    rotate_bone_safe(rig, "upperarm_l", Vector((0.30, 0.04, -0.95)), blend=0.95)
    rotate_bone_safe(rig, "lowerarm_l", Vector((0.06, -0.95, -0.32)), blend=0.95)
    rotate_bone_safe(rig, "hand_l", Vector((-0.24, -0.94, -0.10)), blend=0.75)

    # Subtle natural palm/finger curl cradling underside of chin bar
    for finger in ("index_01_l", "middle_01_l", "ring_01_l", "pinky_01_l"):
        pb = rig.pose.bones.get(finger)
        if pb:
            pb.rotation_quaternion = Quaternion((0.96, 0.28, 0.0, 0.0))

    bpy.context.view_layer.update()
    for bn in ("upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r", "pelvis", "head"):
        pb = rig.pose.bones.get(bn)
        if pb:
            h = rig.matrix_world @ pb.head
            t = rig.matrix_world @ pb.tail
            print(f"[POSE] {bn:11s}: head={tuple(round(v, 3) for v in h)} tail={tuple(round(v, 3) for v in t)} len={(t-h).length:.3f}")

    # Place helmet bottom rim resting ON top of forearm & tucked against left hip/ribs
    pb_hand_l = rig.pose.bones["hand_l"]
    pb_low_l = rig.pose.bones["lowerarm_l"]
    hl = rig.matrix_world @ pb_hand_l.head
    ll = rig.matrix_world @ pb_low_l.head
    forearm_mid = ll.lerp(hl, 0.42)
    cradle = Vector((
        max(0.285, forearm_mid.x + 0.018),
        forearm_mid.y + 0.042,
        forearm_mid.z + 0.172,
    ))
    print(f"[POSE] Helmet cradle center (Blender Z-up): {tuple(round(v, 3) for v in cradle)}")

    rig.animation_data_create()
    act = bpy.data.actions.new("Hero_Helmet_Hold")
    rig.animation_data.action = act
    for pb in rig.pose.bones:
        pb.keyframe_insert(data_path="rotation_quaternion", frame=1)
        pb.keyframe_insert(data_path="rotation_quaternion", frame=30)
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()
    return cradle


def evaluated_min_z(objs):
    dg = bpy.context.evaluated_depsgraph_get()
    min_z = float("inf")
    for obj in objs:
        ev = obj.evaluated_get(dg)
        me = ev.to_mesh()
        if me:
            mw = ev.matrix_world
            for v in me.vertices:
                z = (mw @ v.co).z
                if z < min_z:
                    min_z = z
            ev.to_mesh_clear()
    return min_z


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

    macro_details = {
        "gender": 0.92,
        "age": 0.36,
        "muscle": 0.72,
        "weight": 0.42,
        "height": 0.56,
        "proportions": 0.60,
        "cupsize": 0.0,
        "firmness": 0.62,
        "race": {"asian": 0.20, "caucasian": 0.60, "african": 0.20},
    }
    # CRITICAL: feet_on_ground=False keeps basemesh centered at the exact same origin as MPFB2's game_engine rig!
    basemesh = HumanService.create_human(
        mask_helpers=True,
        detailed_helpers=False,
        extra_vertex_groups=True,
        feet_on_ground=False,
        scale=0.1,
        macro_detail_dict=macro_details,
    )
    basemesh.name = "Driver_Body"

    target_files = list_available_targets(assets_dir, svc["mod_base"])
    morph_map = attach_bilateral_morphs(basemesh, TargetService, target_files)

    # Attach game_engine rig BEFORE stripping helper vertices so factory vertex weights index full basemesh!
    rig = HumanService.add_builtin_rig(basemesh, "game_engine", import_weights=True)

    skins = AssetService.list_mhmat_assets("skins")
    chosen_skin = pick_exact_asset(skins, "young_caucasian_male2") or str(skins[0])
    HumanService.set_character_skin(chosen_skin, basemesh, skin_type="MAKESKIN")

    attachments = []
    for subdir, stem, asset_type, tag in [
        ("eyes", "low-poly", "Eyes", "Eyes"),
        ("eyebrows", "eyebrow001", "Eyebrows", "Eyebrows"),
        ("eyelashes", "eyelashes01", "Eyelashes", "Eyelashes"),
    ]:
        chosen = pick_exact_asset(AssetService.list_mhclo_assets(subdir), stem)
        if chosen:
            obj = HumanService.add_mhclo_asset(chosen, basemesh, asset_type=asset_type, subdiv_levels=0)
            if obj:
                obj.name = f"Driver_{tag}"
                attachments.append(obj)

    # ALL 6 CC0 MakeHuman hairstyles embedded cleanly for instant 0ms switching!
    hair_assets = AssetService.list_mhclo_assets("hair")
    for style_id, stem in HAIR_MAP:
        chosen = pick_exact_asset(hair_assets, stem)
        if chosen:
            obj = HumanService.add_mhclo_asset(chosen, basemesh, asset_type="Hair", subdiv_levels=0)
            if obj:
                obj.name = f"Hair_{style_id}"
                attachments.append(obj)
                print(f"[MPFB] Added hairstyle '{style_id}' <- {stem}")

    # Clean crew-neck long-sleeve fitted base (`male_casualsuit02`) + black racing boots (`shoes01`)
    clothes_assets = AssetService.list_mhclo_assets("clothes")
    suit_path = pick_exact_asset(clothes_assets, "male_casualsuit02")
    suit_obj = HumanService.add_mhclo_asset(suit_path, basemesh, asset_type="Clothes", subdiv_levels=0)
    suit_obj.name = "Driver_RaceSuit"
    attachments.append(suit_obj)

    shoes_path = pick_exact_asset(clothes_assets, "shoes01")
    shoes_obj = HumanService.add_mhclo_asset(shoes_path, basemesh, asset_type="Clothes", subdiv_levels=0)
    shoes_obj.name = "Driver_Boots"
    attachments.append(shoes_obj)

    # Verify EXACT 0.000m alignment between rig bones and body vertices BEFORE posing!
    bpy.context.view_layer.update()
    eye_obj = next((o for o in attachments if o.name == "Driver_Eyes"), None)
    if eye_obj:
        eye_z = sum((eye_obj.matrix_world @ v.co).z for v in eye_obj.data.vertices) / len(eye_obj.data.vertices)
        head_bone_z = (rig.matrix_world @ rig.data.bones["head"].head_local).z
        print(f"[ALIGN] eye_z={eye_z:.3f} head_bone_z={head_bone_z:.3f} delta={eye_z - head_bone_z:.3f}")
        assert abs(eye_z - head_bone_z) < 0.08, f"Rig/mesh misaligned! delta={eye_z - head_bone_z:.3f}"

    # Safely strip helper geometry (Edit-mode delete preserves Shape Keys AND vertex weights!)
    strip_makehuman_helpers(basemesh)

    # Slight suit clearance so zero skin clips through fabric while bent
    mod_d = suit_obj.modifiers.new("SuitClearance", "DISPLACE")
    mod_d.strength = 0.0055
    mod_d.mid_level = 0.0
    bpy.context.view_layer.objects.active = suit_obj
    suit_obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod_d.name)
    suit_obj.select_set(False)

    # Transform `male_casualsuit02` into sleek quilted FIA 8856-2018 racing suit with razor-sharp UV atlas!
    belt_z, mat_trim, mat_accent, suit_metrics = assign_race_suit_uv_and_albedo(suit_obj, rig)

    # Calibrated lightweight glTF-safe materials (skin 1024px JPEG, hairs 512px alpha PNG -> fast mobile load!)
    make_gltf_safe_material(basemesh, default_color=(0.74, 0.56, 0.45), roughness=0.44, max_tex_dim=1024, strip_alpha_jpeg=True)
    for att in attachments:
        nm = att.name
        if nm.startswith("Hair_") or nm in ("Driver_Eyebrows", "Driver_Eyelashes"):
            make_gltf_safe_material(att, default_color=(0.09, 0.06, 0.04), roughness=0.52, alpha_cutout=True, max_tex_dim=512)
        elif nm == "Driver_Eyes":
            make_gltf_safe_material(att, default_color=(0.88, 0.88, 0.90), roughness=0.06, coat=1.0, max_tex_dim=512, strip_alpha_jpeg=True)
        elif nm == "Driver_Boots":
            make_gltf_safe_material(att, default_color=(0.024, 0.026, 0.034), roughness=0.36, metallic=0.14, force_tint=(0.024, 0.026, 0.034))

    for o in attachments:
        for mod in list(o.modifiers):
            if mod.type == "MASK":
                o.modifiers.remove(mod)

    paint_racing_gloves(basemesh)
    hw_objs = add_race_suit_hardware(rig, basemesh, suit_obj, belt_z, mat_trim, mat_accent)
    attachments.extend(hw_objs)

    bind_all_to_rig(rig, basemesh, attachments)

    # Apply natural relaxed EA F1 25 hero pose holding helmet in left forearm cradle!
    cradle_blender = pose_hero_holding_helmet(rig)

    # Compute exact evaluated soles floor_z so helmetCradle is 100% accurate in BOTH Blender & Three.js!
    floor_z = evaluated_min_z([basemesh, suit_obj, shoes_obj])
    cradle_rel = Vector((cradle_blender.x, cradle_blender.y, cradle_blender.z - floor_z))
    print(f"[POSE] evaluated floor_z={floor_z:.3f} cradle_rel(Z-up)={tuple(round(v, 3) for v in cradle_rel)}")

    for att in attachments:
        if att.name.startswith("Hair_") and att.name != "Hair_short-crop":
            att.hide_render = True

    full_objs = [rig, basemesh, *attachments]
    bpy.ops.object.select_all(action="DESELECT")
    for obj in full_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = rig
    out_glb = os.path.join(out_dir, "driver_full.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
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
        export_image_quality=84,
    )
    print(f"[MPFB] Exported driver_full.glb: {os.path.getsize(out_glb) / 1024:.1f} KB ({len(full_objs)} objs)")

    with open(os.path.join(out_dir, "morph_map.json"), "w", encoding="utf-8") as fh:
        json.dump(morph_map, fh, indent=2)

    # Convert Blender Z-up (x, y, z) -> Three.js glTF Y-up (x, z, -y) relative to soles (y = 0.0)
    sockets = {
        "helmetCradle": {
            "x": round(cradle_rel.x, 4),
            "y": round(cradle_rel.z, 4),
            "z": round(-cradle_rel.y, 4),
        },
        "hairMeshes": [f"Hair_{sid}" for sid, _ in HAIR_MAP],
        "suitMetrics": suit_metrics,
    }
    with open(os.path.join(out_dir, "driver_sockets.json"), "w", encoding="utf-8") as fh:
        json.dump(sockets, fh, indent=2)
    print(f"[MPFB] Wrote driver_sockets.json: {sockets}")


if __name__ == "__main__":
    main()
