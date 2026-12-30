"""
modal_forge_humans.py — Zero-local-CPU Modal cloud forge for picture-grade CC0 human & helmet GLBs.

Runs headless Blender 4.3.2 + MPFB2 v2.0.18 + MakeHuman CC0 System Assets + Cycles CPU 4-angle QA
entirely on Modal's cloud servers (8 CPU / 16 GiB RAM), downloading only finished .glb + PNG sheets.

Usage:
  MODAL_PROFILE=limitline modal run scripts/modal_forge_humans.py
"""

from pathlib import Path
import modal

PROJECT = Path(__file__).resolve().parents[1]
BLENDER_URL = "https://download.blender.org/release/Blender4.3/blender-4.3.2-linux-x64.tar.xz"
MPFB_URL = (
    "https://extensions.blender.org/download/"
    "sha256:c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad/"
    "add-on-mpfb-v2.0.18.zip"
)
SYSTEM_ASSETS_URL = (
    "https://files.makehumancommunity.org/asset_packs/"
    "makehuman_system_assets/makehuman_system_assets_cc0.zip"
)

app = modal.App("limitline-asset-forge")

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(
        "curl", "xz-utils", "unzip", "ca-certificates",
        "libx11-6", "libxxf86vm1", "libxfixes3", "libxi6", "libxrender1",
        "libxkbcommon0", "libgl1", "libsm6", "libice6", "libglib2.0-0", "libgomp1",
    )
    .run_commands(
        # Blender 4.3.2 headless
        f"curl -sSL '{BLENDER_URL}' -o /tmp/blender.tar.xz && "
        "mkdir -p /opt/blender && tar -xf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 && "
        "ln -sf /opt/blender/blender /usr/local/bin/blender && rm /tmp/blender.tar.xz",
        # MPFB2 v2.0.18 extension unpacked into Blender's user_default extension path
        f"curl -sSL '{MPFB_URL}' -o /tmp/mpfb.zip && "
        "mkdir -p /tmp/mpfb_unpack /root/.config/blender/4.3/extensions/user_default/mpfb && "
        "unzip -q /tmp/mpfb.zip -d /tmp/mpfb_unpack && "
        "if [ -f /tmp/mpfb_unpack/__init__.py ]; then cp -r /tmp/mpfb_unpack/* /root/.config/blender/4.3/extensions/user_default/mpfb/; "
        "else cp -r /tmp/mpfb_unpack/*/* /root/.config/blender/4.3/extensions/user_default/mpfb/; fi && "
        "rm -rf /tmp/mpfb.zip /tmp/mpfb_unpack",
        # MakeHuman CC0 System Assets unpacked directly into MPFB2 user data directory
        f"curl -sSL '{SYSTEM_ASSETS_URL}' -o /tmp/mh_assets.zip && "
        "mkdir -p /opt/mpfb_assets && unzip -q /tmp/mh_assets.zip -d /opt/mpfb_assets && "
        "mkdir -p /root/.config/blender/4.3/extensions/.user/user_default/mpfb/data && "
        "cp -rn /opt/mpfb_assets/* /root/.config/blender/4.3/extensions/.user/user_default/mpfb/data/ || true && "
        "ls -la /opt/mpfb_assets /root/.config/blender/4.3/extensions/user_default/mpfb | head -n 40 && "
        "rm /tmp/mh_assets.zip",
    )
    .add_local_dir(PROJECT / "scripts" / "blender", remote_path="/opt/scripts", copy=True)
    .add_local_file(PROJECT / "public" / "assets" / "characters" / "helmet.glb", remote_path="/opt/raw_helmet.glb", copy=True)
)


@app.function(image=image, cpu=8, memory=16384, timeout=900)
def forge_all(mode: str = "all") -> dict[str, bytes]:
    import subprocess
    import os

    out = Path("/tmp/forge_out")
    out.mkdir(parents=True, exist_ok=True)
    results: dict[str, bytes] = {}

    def run_cmd(label: str, args: list[str]):
        print(f"=== {label} ===")
        proc = subprocess.run(args, capture_output=True, text=True, env={**os.environ, "MPFB_SRC_DIR": "/root/.config/blender/4.3/extensions/user_default/mpfb"})
        print(proc.stdout[-3500:])
        if proc.stderr.strip():
            print("[stderr]", proc.stderr[-1500:])
        if proc.returncode != 0:
            raise RuntimeError(f"{label} failed with exit code {proc.returncode}")

    if mode == "list":
        root = Path("/opt/mpfb_assets")
        for sub in ("hair", "clothes"):
            items = sorted(p.name for p in (root / sub).rglob("*.mhclo")) if (root / sub).exists() else []
            print(sub, len(items), items)
        return {}

    if mode in ("all", "helmet_ext"):
        src = Path("/opt/raw_helmet.glb")
        if src.exists():
            run_cmd(
                "Normalize & Render CC0 Base Helmet",
                ["blender", "--background", "--python", "/opt/scripts/render_and_normalize_helmet.py", "--", str(src), str(out / "helmet.glb"), str(out / "helmet_sheet.png")],
            )

    if mode in ("all", "helmet"):
        run_cmd(
            "Build FIA GT3 Helmet",
            ["blender", "--background", "--python", "/opt/scripts/build_gt3_helmet.py", "--", str(out)],
        )
        run_cmd(
            "Render Helmet 2x2 Cycles Sheet",
            ["blender", "--background", "--python", "/opt/scripts/render_studio_sheet.py", "--", str(out / "helmet.glb"), str(out / "helmet_sheet.png"), "28"],
        )

    if mode in ("all", "driver"):
        run_cmd(
            "Build CC0 MPFB2 Full-Body Driver (Nomex Suit + 6 Hairs + Hero Pose)",
            ["blender", "--background", "--python", "/opt/scripts/build_mpfb2_driver.py", "--", str(out), "/opt/mpfb_assets"],
        )
        run_cmd(
            "Render Driver Full 2x2 Cycles Sheet (with held CC0 Helmet)",
            ["blender", "--background", "--python", "/opt/scripts/render_studio_sheet.py", "--", str(out / "driver_full.glb"), str(out / "driver_full_sheet.png"), "24", "/opt/raw_helmet.glb"],
        )

    for fn in sorted(out.iterdir()):
        if fn.is_file() and fn.suffix in (".glb", ".png", ".json"):
            results[fn.name] = fn.read_bytes()
            print(f"[OUT] {fn.name}: {len(results[fn.name]) / 1024:.1f} KB")
    return results


@app.local_entrypoint()
def main(mode: str = "all"):
    assets_dir = PROJECT / "public" / "assets" / "characters"
    qa_dir = PROJECT / "docs" / "previews" / "characters"
    assets_dir.mkdir(parents=True, exist_ok=True)
    qa_dir.mkdir(parents=True, exist_ok=True)

    outputs = forge_all.remote(mode)
    for name, data in outputs.items():
        target = (qa_dir / name) if name.endswith(".png") else (assets_dir / name)
        target.write_bytes(data)
        print(f"Saved {target} ({len(data) / 1024:.1f} KB)")
