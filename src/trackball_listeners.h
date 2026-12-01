#ifndef ZDKM_TRACKBALL_LISTENERS_H
#define ZDKM_TRACKBALL_LISTENERS_H

#include <zephyr/devicetree.h>
#include <zephyr/sys/util.h>

/* Standard pointing listeners, including central-side split proxies. Mouse-key emulation
 * is a behavior, not a physical pointing device, and must not appear in the UI. */
#define ZDKM_PHYSICAL_LISTENER(n)                                                                  \
    UTIL_AND(DT_NODE_HAS_STATUS(DT_INST_PHANDLE(n, device), okay),                                   \
             UTIL_NOT(DT_NODE_HAS_COMPAT(DT_INST_PHANDLE(n, device), zmk_behavior_input_two_axis)))

#endif
