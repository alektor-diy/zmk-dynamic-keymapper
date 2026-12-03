"""Check macro loader frame size with Cortex-M4 GCC, using the host platform shim.

This bounds the production function's own frame, not a complete Zephyr call chain.
Usage: python tests/macro-stack.py --cc /path/to/arm-none-eabi-gcc [--baseline HEAD]
"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--cc", default="arm-none-eabi-gcc")
parser.add_argument("--baseline", help="also measure this Git revision before the working tree")
args = parser.parse_args()
repo = Path(__file__).resolve().parent.parent
compiler = shutil.which(args.cc)
if not compiler:
    parser.error("Cortex-M4 GCC not found; supply --cc")
env = os.environ.copy()
env["PATH"] = str(Path(compiler).parent) + os.pathsep + env.get("PATH", "")

with tempfile.TemporaryDirectory(prefix="zdkm-macro-stack-") as name:
    root = Path(name)
    for header in ["drivers/behavior.h", "dt-bindings/zmk/hid_usage_pages.h",
                   "zephyr/kernel.h", "zephyr/logging/log.h", "zephyr/settings/settings.h",
                   "zephyr/sys/byteorder.h"]:
        path = root / header
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("")
    targets = ([args.baseline] if args.baseline else []) + [None]
    for index, revision in enumerate(targets):
        folder = root / str(index)
        folder.mkdir()
        for filename in ["macro.c", "macro.h"]:
            data = subprocess.check_output(["git", "-C", str(repo), "show", revision + ":src/" + filename]) \
                if revision else (repo / "src" / filename).read_bytes()
            (folder / filename).write_bytes(data)
        (folder / "runtime.h").write_text("")
        wrapper = folder / "probe.c"
        wrapper.write_text('#include "' + (repo / "tests/macro-platform.h").as_posix() + '"\n'
                           '#include "macro.c"\n'
                           'int probe(const char *n,size_t l,settings_read_cb cb,void *a)'
                           '{return load_macro(n,l,cb,a);}\n')
        subprocess.run([compiler, "-Os", "-fno-inline", "-mcpu=cortex-m4", "-mthumb",
                        "-fstack-usage", "-I" + str(root), "-c", str(wrapper),
                        "-o", str(folder / "probe.o")], check=True, env=env)
        frames = [int(line.split("\t")[1]) for line in (folder / "probe.su").read_text().splitlines()
                  if line.split("\t")[0].endswith(":load_macro")]
        if len(frames) != 1:
            raise RuntimeError("load_macro frame was not measured")
        print(f"{revision or 'working tree'}: load_macro frame = {frames[0]} bytes")
        if revision is None and frames[0] > 256:
            raise RuntimeError("macro loading must leave room for Settings on main's stack")
