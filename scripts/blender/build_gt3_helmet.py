"""
build_gt3_helmet.py — PASS #2 Picture-grade FIA 8860-2018 full-face GT3 racing helmet (Bell HP77 / Stilo ST5 silhouette).

Key Pass #2 refinements from Pass #1 4-angle Cycles visual audit:
- Sleeker, slightly lower-domed crown profile + longer raked chinbar for authentic GT3 aero proportions.
- Recessed chinbar intake cavity with sleek horizontal carbon louver bars (no chunky block sticking out).
- Low-profile teardrop crown cooling ducts blended seamlessly into top dome.
- Feathered, wider rear ducktail aero spoiler hugging the occipital crest smoothly.
- Authentic tear-off posts positioned symmetrically on the outer visor flanks (not center eye).
- Deeper obsidian EPDM rubber gaskets, darker Zylon brow banner, richer metallic/carbon-weave materials.
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

SPECS = {
    "height": 0.256,           # Slightly lower, sleeker GT3 crown height (Bell HP77 ratio)
    "half_width": 0.130,
    "visor_half_angle": 1.09,  # Wide GT3 field of view (~62.5 deg per side)
    "pivot_angle": 1.24,
    "hans_angle": 1.88,
}


def smoothstep(e0: float, e1: float, x: float) -> float:
    if e1 == e0:
        return 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def shell_point(v: float, theta: float, offset: float = 0.0) -> Vector:
    h = SPECS["height"]
    base_z = 0.008
    # Fuller rounded shoulders with slightly flatter racing crown apex (eliminates egg-point look)
    z_norm = math.sin(v * math.pi * 0.5)
    z = base_z + (h - base_z) * (z_norm ** 0.78)

    profile_lat = (
        0.75
        + 0.29 * math.sin(min(1.0, v * 1.15) * math.pi)
        - 0.09 * smoothstep(0.70, 1.0, v)
    )
    crown_close = math.cos(v * math.pi * 0.5) ** 0.76
    if v >= 0.9999:
        crown_close = 0.0

    ct = math.cos(theta)
    st = math.sin(theta)
    front_weight = smoothstep(-0.35, 0.72, ct)

    # Longer raked front chinbar curving smoothly downward
    chin_protrude = (1.0 - smoothstep(0.0, 0.48, v)) * 0.044 * (max(0.0, ct) ** 1.3)
    cheek_flare = smoothstep(0.05, 0.34, v) * (1.0 - smoothstep(0.38, 0.72, v)) * 0.012 * (st * st)
    brow_ridge = math.exp(-((v - 0.58) / 0.052) ** 2) * 0.0038 * (max(0.0, ct) ** 1.2)
    occipital = math.exp(-((v - 0.42) / 0.21) ** 2) * 0.022 * (max(0.0, -ct) ** 1.55)
    neck_tuck = (1.0 - smoothstep(0.0, 0.22, v)) * 0.018 * (max(0.0, -ct) ** 1.2)
    spine = math.exp(-(st / 0.16) ** 2) * 0.0022 * smoothstep(0.56, 0.90, v) * (1.0 - smoothstep(0.92, 1.0, v))

    rx = SPECS["half_width"] * profile_lat * crown_close + cheek_flare
    ry_front = 0.155 * profile_lat * crown_close + chin_protrude + brow_ridge
    ry_rear = 0.150 * profile_lat * crown_close + occipital - neck_tuck
    ry = ry_front * front_weight + ry_rear * (1.0 - front_weight)

    skirt_z_mod = (1.0 - smoothstep(0.0, 0.25, v)) * (
        0.005 * max(0.0, ct) - 0.008 * max(0.0, -ct)
    )
    chin_flat = 1.0 - 0.045 * (1.0 - smoothstep(0.05, 0.42, v)) * (max(0.0, ct) ** 4)

    p = Vector((rx * st, -ry * ct * chin_flat, max(0.004, z + skirt_z_mod + spine)))
    if offset != 0.0:
        center = Vector((0.0, 0.012, 0.118))
        n = p - center
        if n.length > 1e-6:
            p = p + n.normalized() * offset
    return p


def visor_v_bounds(theta: float):
    az = abs(theta)
    if az > math.pi:
        az = 2.0 * math.pi - az
    half_ang = SPECS["visor_half_angle"]
    t = min(1.0, az / half_ang)
    corner_pull = 0.032 * (t ** 3.2)
    return 0.268 + corner_pull, 0.542 - corner_pull * 0.72


def is_eyeport(v: float, theta: float) -> bool:
    az = abs(theta)
    if az > math.pi:
        az = 2.0 * math.pi - az
    if az > SPECS["visor_half_angle"]:
        return False
    vmin, vmax = visor_v_bounds(theta)
    return vmin < v < vmax


def make_pbr_mat(name, base_color, roughness=0.4, metallic=0.0, coat=0.0, coat_rough=0.06):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_carbon_mat(name):
    """Generates a subtle diagonal 2x2 twill carbon weave texture for spoiler & aero ducts."""
    sz = 128
    img = bpy.data.images.new(f"{name}_Tex", width=sz, height=sz, alpha=False)
    px = [0.0] * (sz * sz * 4)
    for y in range(sz):
        for x in range(sz):
            cell = ((x // 4) + (y // 4)) % 4
            shade = 0.024 if cell in (0, 1) else 0.052
            if ((x % 4) == 0 and (y % 4) == 0):
                shade *= 0.72
            idx = (y * sz + x) * 4
            px[idx] = shade * 0.96
            px[idx + 1] = shade * 1.0
            px[idx + 2] = shade * 1.08
            px[idx + 3] = 1.0
    img.pixels.foreach_set(px)
    img.pack()

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.24
    bsdf.inputs["Metallic"].default_value = 0.16
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_shell_livery_mat():
    w, h = 1024, 512
    img = bpy.data.images.new("Helmet_Livery_Base", width=w, height=h, alpha=False)
    pixels = [0.0] * (w * h * 4)
    c_prim = (0.032, 0.038, 0.052)
    c_sec = (0.86, 0.88, 0.91)
    c_acc = (0.78, 0.055, 0.075)
    for y in range(h):
        vn = y / (h - 1)
        for x in range(w):
            un = x / (w - 1)
            du = abs(un - 0.5) * 2.0
            col = c_prim
            v_band = 0.53 + 0.31 * (1.0 - du)
            if abs(vn - v_band) < 0.042:
                col = c_sec
            elif abs(vn - (v_band - 0.068)) < 0.026:
                col = c_acc
            if vn > 0.72 and du < 0.078:
                col = c_sec
            if vn > 0.72 and 0.078 <= du < 0.104:
                col = c_acc
            if vn < 0.24 and abs(vn - 0.165) < 0.022 and du > 0.12:
                col = c_sec
            if 0.105 < vn < 0.128:
                col = c_acc
            idx = (y * w + x) * 4
            pixels[idx] = col[0]
            pixels[idx + 1] = col[1]
            pixels[idx + 2] = col[2]
            pixels[idx + 3] = 1.0
    img.pixels.foreach_set(pixels)
    img.pack()

    mat = bpy.data.materials.new("Mat_Helmet_Shell")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.34
    bsdf.inputs["Roughness"].default_value = 0.14
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.028
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def finalize_obj(name, bm, mat, col, smooth=True, solidify=0.0):
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.normal_update()
    if bm.faces:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    obj.data.materials.append(mat)
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    if solidify > 0.0:
        mod = obj.modifiers.new("Solidify", "SOLIDIFY")
        mod.thickness = solidify
        mod.offset = -1.0
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.select_set(False)
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj


def ensure_box_uvs(obj, scale=14.0):
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                u, v = co.x * scale + 0.5, co.y * scale + 0.5
            elif ax >= ay:
                u, v = co.y * scale + 0.5, co.z * scale
            else:
                u, v = co.x * scale + 0.5, co.z * scale
            uv_layer[li].uv = (u, v)


def build_shell_and_liner(col, mat_shell, mat_liner, mat_gasket):
    n_theta = 76
    n_v = 36
    vs = [i / n_v for i in range(n_v + 1)]
    thetas = [(-math.pi + (2.0 * math.pi * j) / n_theta) for j in range(n_theta)]

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    grid = [[bm.verts.new(shell_point(v, th, 0.0)) for th in thetas] for v in vs]

    for iv in range(n_v):
        v_mid = 0.5 * (vs[iv] + vs[iv + 1])
        for it in range(n_theta):
            it2 = (it + 1) % n_theta
            th_mid = thetas[it] + math.pi / n_theta
            if is_eyeport(v_mid, th_mid):
                continue
            try:
                f = bm.faces.new((grid[iv][it], grid[iv][it2], grid[iv + 1][it2], grid[iv + 1][it]))
                u0 = 0.5 + thetas[it] / (2.0 * math.pi)
                u1 = 0.5 + (thetas[it] + 2.0 * math.pi / n_theta) / (2.0 * math.pi)
                for loop, uv in zip(f.loops, [(u0, vs[iv]), (u1, vs[iv]), (u1, vs[iv + 1]), (u0, vs[iv + 1])]):
                    loop[uv_layer].uv = uv
            except ValueError:
                pass

    top_v = bm.verts.new(shell_point(1.0, 0.0, 0.0))
    for it in range(n_theta):
        it2 = (it + 1) % n_theta
        try:
            f = bm.faces.new((grid[n_v][it], grid[n_v][it2], top_v))
            u0 = 0.5 + thetas[it] / (2.0 * math.pi)
            for loop in f.loops:
                loop[uv_layer].uv = (u0, 1.0)
        except ValueError:
            pass
    finalize_obj("Helmet_Shell", bm, mat_shell, col, smooth=True, solidify=0.0052)

    bm_in = bmesh.new()
    in_grid = [[bm_in.verts.new(shell_point(v, th, -0.009)) for th in thetas] for v in vs[:-1]]
    for iv in range(len(in_grid) - 1):
        for it in range(n_theta):
            it2 = (it + 1) % n_theta
            try:
                bm_in.faces.new((in_grid[iv][it], in_grid[iv + 1][it], in_grid[iv + 1][it2], in_grid[iv][it2]))
            except ValueError:
                pass
    liner_obj = finalize_obj("Helmet_Liner", bm_in, mat_liner, col, smooth=True)
    ensure_box_uvs(liner_obj)

    bm_g = bmesh.new()
    n_arc = 58
    half_ang = SPECS["visor_half_angle"]
    ring_pts = []
    for i in range(n_arc + 1):
        th = -half_ang + (2.0 * half_ang * i) / n_arc
        _, vmax = visor_v_bounds(th)
        ring_pts.append((vmax, th))
    for i in range(n_arc, -1, -1):
        th = -half_ang + (2.0 * half_ang * i) / n_arc
        vmin, _ = visor_v_bounds(th)
        ring_pts.append((vmin, th))

    tube_r = 0.0046
    n_sides = 10
    tube_rings = []
    for idx, (vv, th) in enumerate(ring_pts):
        p = shell_point(vv, th, 0.0010)
        p_next = shell_point(*ring_pts[(idx + 1) % len(ring_pts)], 0.0010)
        tang = (p_next - p).normalized()
        out_n = (p - Vector((0.0, 0.01, 0.12))).normalized()
        binorm = tang.cross(out_n).normalized()
        tube_rings.append([
            bm_g.verts.new(p + out_n * (math.cos(2.0 * math.pi * s / n_sides) * tube_r) + binorm * (math.sin(2.0 * math.pi * s / n_sides) * tube_r))
            for s in range(n_sides)
        ])
    for i in range(len(tube_rings)):
        r0, r1 = tube_rings[i], tube_rings[(i + 1) % len(tube_rings)]
        for s in range(n_sides):
            sn = (s + 1) % n_sides
            bm_g.faces.new((r0[s], r1[s], r1[sn], r0[sn]))
    gasket_obj = finalize_obj("Helmet_Eyeport_Gasket", bm_g, mat_gasket, col, smooth=True)
    ensure_box_uvs(gasket_obj)

    bm_b = bmesh.new()
    base_rings = []
    for it, th in enumerate(thetas):
        p = shell_point(0.0, th, 0.0008)
        out_n = Vector((math.sin(th), -math.cos(th), 0.0)).normalized()
        up_n = Vector((0.0, 0.0, 1.0))
        base_rings.append([
            bm_b.verts.new(p + out_n * (math.cos(2.0 * math.pi * s / 12) * 0.0076) + up_n * (math.sin(2.0 * math.pi * s / 12) * 0.0072))
            for s in range(12)
        ])
    for i in range(n_theta):
        r0, r1 = base_rings[i], base_rings[(i + 1) % n_theta]
        for s in range(12):
            sn = (s + 1) % 12
            bm_b.faces.new((r0[s], r1[s], r1[sn], r0[sn]))
    base_obj = finalize_obj("Helmet_Base_Gasket", bm_b, mat_gasket, col, smooth=True)
    ensure_box_uvs(base_obj)


def build_visor_and_strip(col, mat_visor, mat_strip):
    half_ang = SPECS["visor_half_angle"] + 0.06
    n_u = 48
    n_v = 14
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    grid = []
    for iu in range(n_u + 1):
        fu = iu / n_u
        th = -half_ang + 2.0 * half_ang * fu
        vmin, vmax = visor_v_bounds(th)
        col_verts = []
        for iv in range(n_v + 1):
            fv = iv / n_v
            vv = (vmin - 0.007) + ((vmax + 0.006) - (vmin - 0.007)) * fv
            col_verts.append((bm.verts.new(shell_point(vv, th, 0.0040)), fu, fv))
        grid.append(col_verts)
    for iu in range(n_u):
        for iv in range(n_v):
            a, ua, va = grid[iu][iv]
            b, ub, vb = grid[iu + 1][iv]
            c, uc, vc = grid[iu + 1][iv + 1]
            d, ud, vd = grid[iu][iv + 1]
            f = bm.faces.new((a, b, c, d))
            for loop, uv in zip(f.loops, [(ua, va), (ub, vb), (uc, vc), (ud, vd)]):
                loop[uv_layer].uv = uv
    finalize_obj("Helmet_Visor", bm, mat_visor, col, smooth=True, solidify=0.0026)

    # Flush matte-carbon Zylon sun-banner brow strip overlapping top edge of visor cleanly
    bm_s = bmesh.new()
    uv_s = bm_s.loops.layers.uv.new("UVMap")
    s_grid = []
    for iu in range(n_u + 1):
        fu = iu / n_u
        th = -half_ang * 0.90 + 1.80 * half_ang * fu
        _, vmax = visor_v_bounds(th)
        col_verts = []
        for iv in range(4):
            fv = iv / 3
            vv = vmax - 0.036 + fv * 0.042
            col_verts.append((bm_s.verts.new(shell_point(vv, th, 0.0056)), fu, fv))
        s_grid.append(col_verts)
    for iu in range(n_u):
        for iv in range(3):
            a, ua, va = s_grid[iu][iv]
            b, ub, vb = s_grid[iu + 1][iv]
            c, uc, vc = s_grid[iu + 1][iv + 1]
            d, ud, vd = s_grid[iu][iv + 1]
            f = bm_s.faces.new((a, b, c, d))
            for loop, uv in zip(f.loops, [(ua, va), (ub, vb), (uc, vc), (ud, vd)]):
                loop[uv_s].uv = uv
    finalize_obj("Helmet_Visor_Strip", bm_s, mat_strip, col, smooth=True, solidify=0.0010)


def build_aero_spoiler(col, mat_carbon):
    """Wide, razor-tapered feathered rear ducktail aero spoiler hugging the shell."""
    bm = bmesh.new()
    n_x = 32
    rings = []
    for ix in range(n_x + 1):
        fx = ix / n_x * 2.0 - 1.0  # -1..+1
        edge_taper = max(0.06, 1.0 - (abs(fx) ** 2.1))
        th = math.pi - fx * 0.86
        p_lead = shell_point(0.68 - 0.05 * fx * fx, th, 0.0012)
        p_mid = shell_point(0.57 - 0.045 * fx * fx, th, 0.011 * edge_taper + 0.0015)
        p_trail = shell_point(0.49 - 0.04 * fx * fx, th, 0.022 * edge_taper + 0.0015)
        p_lip = shell_point(0.482 - 0.04 * fx * fx, th, 0.020 * edge_taper + 0.0005)
        p_under = shell_point(0.50 - 0.04 * fx * fx, th, -0.002)
        p_base = shell_point(0.64 - 0.05 * fx * fx, th, -0.003)
        rings.append([bm.verts.new(p) for p in (p_lead, p_mid, p_trail, p_lip, p_under, p_base)])
    for ix in range(n_x):
        r0, r1 = rings[ix], rings[ix + 1]
        for s in range(6):
            sn = (s + 1) % 6
            bm.faces.new((r0[s], r1[s], r1[sn], r0[sn]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    obj = finalize_obj("Helmet_Spoiler", bm, mat_carbon, col, smooth=True)
    ensure_box_uvs(obj)


def build_vents(col, mat_carbon, mat_dark, mat_metal):
    bm = bmesh.new()

    def add_sculpted_box(center: Vector, size: Vector, rot_mat: Matrix):
        mat = Matrix.Translation(center) @ rot_mat @ Matrix.Diagonal((size.x, size.y, size.z, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=mat)

    # Flush sculpted chinbar intake frame (embedded snugly into chin curve)
    chin_p = shell_point(0.155, 0.0, 0.0002)
    add_sculpted_box(chin_p, Vector((0.068, 0.0085, 0.017)), Matrix.Rotation(0.24, 4, "X"))

    # Sleek low-profile teardrop crown cooling ducts blended along dome curvature
    for side in (-1, 1):
        for step in range(4):
            vv = 0.70 + step * 0.046
            t = step / 3
            p = shell_point(vv, side * 0.24, 0.0012 + (1.0 - t) * 0.0018)
            n = (p - Vector((0.0, 0.01, 0.118))).normalized()
            rot = n.to_track_quat("Z", "Y").to_matrix().to_4x4()
            add_sculpted_box(p, Vector((0.015 - t * 0.004, 0.021, 0.0042 - t * 0.0014)), rot)

        # Low-profile rear extractor slits
        ep = shell_point(0.71, math.pi - side * 0.34, 0.0018)
        en = (ep - Vector((0.0, 0.01, 0.118))).normalized()
        add_sculpted_box(ep, Vector((0.022, 0.014, 0.005)), en.to_track_quat("Z", "Y").to_matrix().to_4x4())

    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.0014, segments=2, affect="EDGES", clamp_overlap=True)
    obj = finalize_obj("Helmet_Vents", bm, mat_carbon, col, smooth=True)
    ensure_box_uvs(obj)

    # Dark recessed chin intake grille slats
    bm_d = bmesh.new()
    for dz in (-0.004, 0.002):
        gp = shell_point(0.155 + dz * 2.5, 0.0, 0.0045)
        bmesh.ops.create_cube(bm_d, size=1.0, matrix=Matrix.Translation(gp) @ Matrix.Rotation(0.24, 4, "X") @ Matrix.Diagonal((0.056, 0.003, 0.0028, 1.0)))
    g_obj = finalize_obj("Helmet_Chin_Grille", bm_d, mat_dark, col, smooth=False)
    ensure_box_uvs(g_obj)

    # Sleek center visor locking button
    bm_t = bmesh.new()
    lp = shell_point(0.242, 0.0, 0.0052)
    bmesh.ops.create_cube(bm_t, size=1.0, matrix=Matrix.Translation(lp) @ Matrix.Diagonal((0.020, 0.0055, 0.009, 1.0)))
    bmesh.ops.bevel(bm_t, geom=list(bm_t.edges), offset=0.0012, segments=2, affect="EDGES", clamp_overlap=True)
    t_obj = finalize_obj("Helmet_Visor_Latch", bm_t, mat_metal, col, smooth=True)
    ensure_box_uvs(t_obj)


def build_lathed_disc(bm, center: Vector, normal: Vector, profile, segs=28):
    rot = normal.normalized().to_track_quat("Z", "Y").to_matrix()
    rings = []
    for r, h in profile:
        rings.append([
            bm.verts.new(center + rot @ Vector((math.cos(2.0 * math.pi * s / segs) * r, math.sin(2.0 * math.pi * s / segs) * r, h)))
            for s in range(segs)
        ])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])


def build_hardware_and_hans(col, mat_metal, mat_ti):
    bm_hw = bmesh.new()
    pivot_profile = [
        (0.0172, -0.0020),
        (0.0168, 0.0028),
        (0.0138, 0.0048),
        (0.0096, 0.0048),
        (0.0090, 0.0028),
        (0.0058, 0.0028),
        (0.0050, 0.0056),
        (0.0024, 0.0056),
    ]
    for side in (-1, 1):
        th = side * SPECS["pivot_angle"]
        p = shell_point(0.41, th, 0.0038)
        n = (p - Vector((0.0, 0.015, 0.12))).normalized()
        build_lathed_disc(bm_hw, p, n, pivot_profile, segs=28)
        # Authentic wide-flank tear-off posts (outer third of visor, never dead-center!)
        tp = shell_point(0.425, side * 0.96, 0.0068)
        tn = (tp - Vector((0.0, 0.015, 0.12))).normalized()
        build_lathed_disc(bm_hw, tp, tn, [(0.0036, -0.001), (0.0032, 0.0036), (0.0020, 0.0044)], segs=18)

    hw_obj = finalize_obj("Helmet_Hardware", bm_hw, mat_metal, col, smooth=True)
    ensure_box_uvs(hw_obj)

    bm_hans = bmesh.new()
    hans_profile = [
        (0.0088, -0.0015),
        (0.0084, 0.0028),
        (0.0048, 0.0038),
        (0.0048, 0.0088),
        (0.0088, 0.0098),
        (0.0084, 0.0132),
        (0.0062, 0.0145),
    ]
    for side in (-1, 1):
        th = side * SPECS["hans_angle"]
        p = shell_point(0.20, th, 0.0008)
        n = (p - Vector((0.0, 0.025, 0.092))).normalized()
        build_lathed_disc(bm_hans, p, n, hans_profile, segs=24)
    hans_obj = finalize_obj("Helmet_HANS_Posts", bm_hans, mat_ti, col, smooth=True)
    ensure_box_uvs(hans_obj)


def ground_collection(col):
    bpy.context.view_layer.update()
    min_z = min(
        (obj.matrix_world @ Vector(corner)).z
        for obj in col.objects
        if obj.type == "MESH"
        for corner in obj.bound_box
    )
    for obj in col.objects:
        if obj.type == "MESH":
            obj.location.z -= min_z
    bpy.context.view_layer.update()


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out_dir = argv[0] if argv else "."
    os.makedirs(out_dir, exist_ok=True)
    out_glb = os.path.join(out_dir, "helmet.glb")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    col = bpy.data.collections.new("GT3_Helmet")
    bpy.context.scene.collection.children.link(col)

    mat_shell = make_shell_livery_mat()
    mat_liner = make_pbr_mat("Mat_Helmet_Liner", (0.025, 0.028, 0.032), roughness=0.90, metallic=0.04)
    mat_gasket = make_pbr_mat("Mat_Helmet_Gasket", (0.018, 0.020, 0.024), roughness=0.84, metallic=0.02)
    mat_visor = make_pbr_mat("Mat_Helmet_Visor", (0.76, 0.10, 0.13), roughness=0.03, metallic=0.96, coat=1.0, coat_rough=0.015)
    mat_strip = make_pbr_mat("Mat_Helmet_Visor_Strip", (0.018, 0.020, 0.026), roughness=0.28, metallic=0.12, coat=0.5)
    mat_carbon = make_carbon_mat("Mat_Helmet_Carbon")
    mat_metal = make_pbr_mat("Mat_Helmet_Hardware", (0.72, 0.75, 0.80), roughness=0.20, metallic=0.97)
    mat_ti = make_pbr_mat("Mat_Helmet_Titanium", (0.58, 0.56, 0.51), roughness=0.26, metallic=0.96)

    build_shell_and_liner(col, mat_shell, mat_liner, mat_gasket)
    build_visor_and_strip(col, mat_visor, mat_strip)
    build_aero_spoiler(col, mat_carbon)
    build_vents(col, mat_carbon, mat_liner, mat_metal)
    build_hardware_and_hans(col, mat_metal, mat_ti)
    ground_collection(col)

    bpy.ops.object.select_all(action="DESELECT")
    for obj in col.objects:
        if obj.type == "MESH":
            obj.select_set(True)
    bpy.context.view_layer.objects.active = col.objects[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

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

    total_tris = sum(sum(max(0, len(p.vertices) - 2) for p in o.data.polygons) for o in col.objects if o.type == "MESH")
    print(f"[HELMET] Pass #2 exported {out_glb}: {len(col.objects)} parts, {total_tris} tris, {os.path.getsize(out_glb) / 1024:.1f} KB")


if __name__ == "__main__":
    main()
