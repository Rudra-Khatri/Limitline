"""Serve the production game and multiplayer rooms from one Modal endpoint."""

import subprocess
from pathlib import Path

import modal


PROJECT = Path(__file__).resolve().parents[1]
PORT = 8000
app = modal.App("limitline")
image = (
    modal.Image.from_registry("node:22-bookworm-slim", add_python="3.12")
    .add_local_file(PROJECT / "package.json", remote_path="/opt/limitline/package.json", copy=True)
    .add_local_file(PROJECT / "package-lock.json", remote_path="/opt/limitline/package-lock.json", copy=True)
    .run_commands("npm ci --prefix /opt/limitline --omit=dev --no-audit --no-fund")
    .add_local_dir(PROJECT / "dist", remote_path="/opt/limitline/dist", copy=True)
    .add_local_file(PROJECT / "scripts" / "multiplayer.mjs", remote_path="/opt/limitline/multiplayer.mjs", copy=True)
    .add_local_file(PROJECT / "scripts" / "roomCatalog.json", remote_path="/opt/limitline/roomCatalog.json", copy=True)
    .run_commands(
        "find /opt/limitline/dist -type f "
        "\\( -name '*.html' -o -name '*.js' -o -name '*.css' -o -name '*.json' -o -name '*.svg' "
        "-o -name '*.bin' -o -name '*.glb' -o -name '*.hdr' -o -name '*.wasm' -o -name '*.txt' -o -name '*.md' \\) "
        "-exec gzip -k -6 {} +"
    )
)


@app.function(
    image=image,
    env={"NODE_ENV": "production"},
    secrets=[modal.Secret.from_name("limitline-owner")],
    cpu=0.25,
    memory=256,
    min_containers=0,
    max_containers=1,
    scaledown_window=300,
    region=["ap-south", "ap"],
    routing_region="ap-south",
)
@modal.concurrent(max_inputs=100)
@modal.web_server(PORT, startup_timeout=30, label="limitline")
def serve():
    # A single container keeps concurrent room requests in the same Node process.
    subprocess.Popen(
        [
            "node",
            "--max-old-space-size=192",
            "/opt/limitline/multiplayer.mjs",
            "--root",
            "/opt/limitline/dist",
            "--host",
            "0.0.0.0",
            "--port",
            str(PORT),
        ]
    )
