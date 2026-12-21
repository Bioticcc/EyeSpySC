"""Build the eyespysc command-line sidecar for the system this runs on."""

from __future__ import annotations

import os
from pathlib import Path

from PyInstaller.building.build_main import EXE, PYZ, Analysis

target = os.environ["EYESPYSC_SIDECAR_TARGET"]
resource_stage = Path(os.environ["EYESPYSC_SIDECAR_RESOURCE_STAGE"])
if not resource_stage.is_dir():
    raise SystemExit(f"Resource staging directory is missing: {resource_stage}")

backend_root = Path(SPECPATH).resolve().parent  # noqa: F821 (defined by PyInstaller)
icon = backend_root.parent / "desktop" / "src-tauri" / "icons" / "icon.ico"

analysis = Analysis(
    [str(backend_root / "packaging" / "eyespysc_entry.py")],
    pathex=[str(backend_root / "src")],
    binaries=[],
    # build_revision.txt lands next to the frozen eyespysc modules, where
    # sperm_count.BUILD_REVISION_FILE looks for it.
    datas=[(str(resource_stage / "build_revision.txt"), "eyespysc")],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    # Never bundle contrib thinning or GUI toolkits.
    excludes=["tkinter"],
    noarchive=False,
)
pyz = PYZ(analysis.pure)
EXE(
    pyz,
    analysis.scripts,
    analysis.binaries,
    analysis.zipfiles,
    analysis.datas,
    # PyInstaller adds .exe on Windows.
    name=f"eyespysc-cli-{target}",
    icon=str(icon) if "windows" in target else None,
    console=True,
    # Compressed programs look suspicious to Windows virus scanners.
    upx=False,
)
