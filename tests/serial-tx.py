"""Compile and exercise the production UART-callback transmitter on the host."""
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
    env["PATH"] = str(Path(compiler).parent) + os.pathsep + env.get("PATH", "")
with tempfile.TemporaryDirectory(prefix="zdkm-serial-tx-") as name:
    root = Path(name)
    for header in ["zephyr/device.h", "zephyr/drivers/uart.h", "zephyr/kernel.h"]:
        path = root / header
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("")
    output = root / "serial-tx.exe"
    subprocess.run([args.cc, "-std=gnu11", "-Wall", "-Wextra", "-Werror", "-Wno-unused-parameter",
                    "-I" + str(root), str(repo / "tests/serial-tx.c"), "-o", str(output)], check=True, env=env)
    subprocess.run([str(output)], check=True, env=env)
