"""Compile the adapter against an actual ZMK checkout (or its local Git objects), offline.

Usage: python tests/trackball-auto.py /path/to/zmk [--cc /path/to/gcc]
The corresponding Zephyr Git checkout must be at /path/to/zmk/zephyr.
"""
import argparse
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("zmk", type=Path)
parser.add_argument("--cc", default="gcc")
args = parser.parse_args()
repo = Path(__file__).resolve().parent.parent


def git_source(root, path):
    return subprocess.check_output(["git", "-C", str(root), "show", "HEAD:" + path])


with tempfile.TemporaryDirectory(prefix="zdkm-auto-listener-") as name:
    root = Path(name)
    stock = root / "stock_input_listener.c"
    stock.write_bytes(git_source(args.zmk, "app/src/pointing/input_listener.c"))
    # Use Zephyr's actual conditional/preprocessor utilities so DT filtering is exercised too.
    headers = ["util_macro.h", "util_internal.h", "util_loops.h", "util_listify.h", "util_internal_is_eq.h",
               "util_internal_util_inc.h", "util_internal_util_dec.h", "util_internal_util_x2.h"]
    for header in headers:
        path = root / "zephyr/sys" / header
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(git_source(args.zmk / "zephyr", "include/zephyr/sys/" + header))
    for header in ["zephyr/devicetree.h", "zephyr/sys/util.h", "zephyr/device.h", "zephyr/kernel.h",
                   "zephyr/input/input.h", "zephyr/logging/log.h", "zephyr/settings/settings.h",
                   "zephyr/dt-bindings/input/input-event-codes.h", "drivers/input_processor.h",
                   "zmk/endpoints.h", "zmk/pointing.h", "zmk/hid.h", "zmk/keymap.h"]:
        path = root / header
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("")
    for no_physical, no_listeners in [(0, 0), (1, 0), (0, 1)]:
        output = root / ("test-%d-%d.exe" % (no_physical, no_listeners))
        command = [args.cc, "-std=gnu11", "-Wall", "-Wextra", "-Werror", "-Wno-unused-parameter",
                   "-ftrack-macro-expansion=0", "-fmax-errors=6",
                   "-DNO_PHYSICAL=%d" % no_physical,
                   "-DNO_LISTENERS=%d" % no_listeners,
                   '-DZDKM_STOCK_INPUT_LISTENER="%s"' % stock.as_posix(),
                   "-include", str(repo / "tests/trackball-platform.h"), "-I" + str(root),
                   "-I" + str(repo / "include"), str(repo / "tests/trackball-auto.c"),
                   str(repo / "src/trackball.c"), "-o", str(output)]
        subprocess.run(command, check=True)
        subprocess.run([str(output)], check=True)
        print("Automatic listener integration passed (no physical devices=%d, no listeners=%d)" %
              (no_physical, no_listeners))
