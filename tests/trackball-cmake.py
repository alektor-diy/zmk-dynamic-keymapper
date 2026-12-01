"""Check source replacement and compatibility guards without building any firmware."""
import argparse
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("zmk", type=Path)
parser.add_argument("--cmake", default="cmake")
parser.add_argument("--ninja", default="ninja")
parser.add_argument("--cc", default="gcc")
args = parser.parse_args()
repo = Path(__file__).resolve().parent.parent
stock = subprocess.check_output(["git", "-C", str(args.zmk), "show", "HEAD:app/src/pointing/input_listener.c"])

fixture = r'''
cmake_minimum_required(VERSION 3.20)
project(zdkm_adapter_fixture C)
set(APPLICATION_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}")
add_library(app STATIC dummy.c)
set(CONFIG_ZDKM TRUE)
set(CONFIG_ZMK_INPUT_LISTENER TRUE)
add_subdirectory("@REPO@" zdkm-module)
target_sources(app PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src/pointing/input_listener.c")
if(DUPLICATE_SOURCE)
  target_sources(app PRIVATE "src/pointing/input_listener.c")
endif()
function(verify_adapter)
  get_target_property(sources app SOURCES)
  set(adapters 0)
  foreach(source IN LISTS sources)
    if(source MATCHES "src/pointing/input_listener[.]c$")
      message(FATAL_ERROR "Stock listener remains registered")
    endif()
    if(source MATCHES "src/trackball_listener[.]c$")
      math(EXPR adapters "${adapters} + 1")
      get_source_file_property(defs "${source}" COMPILE_DEFINITIONS)
      if(NOT defs MATCHES "ZDKM_STOCK_INPUT_LISTENER=")
        message(FATAL_ERROR "Adapter include definition missing")
      endif()
    endif()
  endforeach()
  if(NOT adapters EQUAL 1)
    message(FATAL_ERROR "Adapter must be registered exactly once")
  endif()
  message(STATUS "Adapter source and include definition verified")
endfunction()
cmake_language(DEFER CALL verify_adapter)
'''

with tempfile.TemporaryDirectory(prefix="zdkm-cmake-") as name:
    root = Path(name)
    source = root / "source"
    pointing = source / "src/pointing"
    pointing.mkdir(parents=True)
    stockpath = pointing / "input_listener.c"
    (source / "dummy.c").write_text("int fixture;\n")
    (source / "CMakeLists.txt").write_text(fixture.replace("@REPO@", repo.as_posix()))
    for case in ["normal", "duplicate", "changed-api"]:
        stockpath.write_bytes(stock.replace(b"static int filter_with_input_config(", b"static int changed_filter(")
                              if case == "changed-api" else stock)
        command = [args.cmake, "-S", str(source), "-B", str(root / case), "-G", "Ninja",
                   "-DCMAKE_MAKE_PROGRAM=" + args.ninja, "-DCMAKE_C_COMPILER=" + args.cc]
        if case == "duplicate":
            command.append("-DDUPLICATE_SOURCE=ON")
        result = subprocess.run(command, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        output = " ".join(result.stdout.split())
        if case == "normal":
            assert result.returncode == 0, result.stdout
            assert "Adapter source and include definition verified" in output, result.stdout
        else:
            assert result.returncode != 0, result.stdout
            expected = "exactly one stock" if case == "duplicate" else "adapter interface changed"
            assert expected in output, result.stdout
        print("CMake adapter check passed:", case)
