"""Run production macro storage/playback tests using a host C compiler."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--cc", default="gcc")
args = parser.parse_args()
repo = Path(__file__).resolve().parent.parent
env = os.environ.copy()
compiler = shutil.which(args.cc)
if compiler:
    # MinGW's compiler subprocesses and generated tests need its runtime DLLs.
    env["PATH"] = str(Path(compiler).parent) + os.pathsep + env.get("PATH", "")
with tempfile.TemporaryDirectory(prefix="zdkm-macros-") as name:
    root = Path(name)
    for header in ["drivers/behavior.h", "dt-bindings/zmk/hid_usage_pages.h",
                   "zephyr/kernel.h", "zephyr/logging/log.h", "zephyr/settings/settings.h",
                   "zephyr/sys/byteorder.h"]:
        path = root / header
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("")
    output = root / "macros.exe"
    subprocess.run([args.cc, "-std=gnu11", "-Wall", "-Wextra", "-Werror",
                    "-Wno-unused-parameter", "-Wno-unused-variable", "-Wno-unused-function",
                    "-I" + str(root), str(repo / "tests/macros.c"), "-o", str(output)], check=True, env=env)
    subprocess.run([str(output)], check=True, env=env)
