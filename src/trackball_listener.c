/*
 * Reuse the selected ZMK version's listener implementation without editing or copying it.
 * Register our callbacks instead of its callbacks so adjustments run AFTER its complete
 * processor chain, including custom routers and layer overrides, and BEFORE HID output.
 */
#include <zephyr/input/input.h>
#include "trackball.h"
#include "trackball_listeners.h"

#pragma push_macro("INPUT_CALLBACK_DEFINE")
#undef INPUT_CALLBACK_DEFINE
#define INPUT_CALLBACK_DEFINE(...)
#include ZDKM_STOCK_INPUT_LISTENER
#pragma pop_macro("INPUT_CALLBACK_DEFINE")

#if VALID_LISTENER_COUNT > 0

#define ZDKM_REGISTER_PHYSICAL(n)                                                                  \
    static const struct input_listener_config zdkm_passthrough_##n = {.listener_index = n};          \
    static void zdkm_input_handler_##n(struct input_event *event) {                                 \
        struct input_event filtered = *event;                                                     \
        zdkm_trackball_begin(n);                                                                   \
        int ret = filter_with_input_config(&config_##n, &data_##n, &filtered);                      \
        if (ret == ZMK_INPUT_PROC_CONTINUE) {                                                      \
            zdkm_trackball_adjust(n, &filtered);                                                   \
            /* An empty config avoids executing existing processors a second time. */             \
            input_handler(&zdkm_passthrough_##n, &data_##n, &filtered);                             \
        } else if (ret < 0) {                                                                     \
            LOG_ERR("Error applying input processors: %d", ret);                                  \
        }                                                                                        \
        /* A consumed sync event must still close our settings snapshot. */                        \
        zdkm_trackball_end(n, event->sync);                                                         \
    }                                                                                            \
    INPUT_CALLBACK_DEFINE(DEVICE_DT_GET(DT_INST_PHANDLE(n, device)), zdkm_input_handler_##n);

#define ZDKM_REGISTER_LISTENER(n)                                                                  \
    COND_CODE_1(DT_NODE_HAS_STATUS(DT_INST_PHANDLE(n, device), okay),                                 \
                (COND_CODE_1(ZDKM_PHYSICAL_LISTENER(n), (ZDKM_REGISTER_PHYSICAL(n)),                  \
                             (INPUT_CALLBACK_DEFINE(DEVICE_DT_GET(DT_INST_PHANDLE(n, device)),       \
                                                    input_handler_##n);))), ())

DT_INST_FOREACH_STATUS_OKAY(ZDKM_REGISTER_LISTENER)

#endif
