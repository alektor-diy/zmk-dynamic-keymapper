/* Minimal host platform for compiling the real ZMK listener and the ZDKM adapter together. */
#pragma once
#include <assert.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <errno.h>
#include <zephyr/sys/util_macro.h>

#define CONFIG_ZMK_INPUT_LISTENER 1
#define CONFIG_ZMK_POINTING_SMOOTH_SCROLLING 0
#define BUILD_ASSERT(x, message) _Static_assert(x, message)
#define ARRAY_SIZE(x) (sizeof(x) / sizeof((x)[0]))
#define _CONCAT(a, b) UTIL_CAT(a, b)
#define LOG_MODULE_DECLARE(...)
#define LOG_DBG(...)
#define LOG_ERR(...)

#if NO_LISTENERS
#define DT_INST_FOREACH_STATUS_OKAY(fn)
#else
#define DT_INST_FOREACH_STATUS_OKAY(fn) fn(0) fn(1) fn(2) fn(3)
#endif
#define DT_INST_PHANDLE(n, prop) UTIL_CAT(dev_, n)
#define DT_DRV_INST(n) UTIL_CAT(listener_, n)
#define DT_NODE_HAS_STATUS(node, status) UTIL_CAT(okay_, node)
#define okay_dev_0 1
#define okay_dev_1 1
#define okay_dev_2 1
#define okay_dev_3 0
#define DT_NODE_HAS_COMPAT(node, compat) UTIL_CAT(emulated_, node)
#define emulated_dev_0 NO_PHYSICAL
#define emulated_dev_1 NO_PHYSICAL
#define emulated_dev_2 1
#define emulated_dev_3 0
#define DT_NODE_PATH(node) UTIL_CAT(path_, node)
#define path_listener_0 "/left"
#define path_listener_1 "/split/right"
#define DT_NODE_HAS_PROP(node, prop) UTIL_CAT(has_processors_, node)
#define has_processors_listener_0 1
#define has_processors_listener_1 1
#define has_processors_listener_2 0
#define has_processors_listener_3 0
#define has_processors_override_0 1
#define DT_PROP_LEN_OR(node, prop, fallback) DT_NODE_HAS_PROP(node, prop)
#define DT_PROP_LEN(node, prop) 1
#define DT_FOREACH_PROP_ELEM(node, prop, fn) fn(node, prop, 0)
#define DT_PHANDLE_BY_IDX(node, prop, idx) router
#define DT_PROP(node, prop) 0
#define DT_PROP_OR(node, prop, fallback) 0
#define DT_PROP_BY_IDX(node, prop, idx) 1
#define DT_FOREACH_PROP_ELEM_SEP(node, prop, fn, sep) fn(node, prop, 0)
#define DT_INST_FOREACH_CHILD_VARGS(n, fn, ...) UTIL_CAT(child_, n)(fn, __VA_ARGS__)
#define child_0(fn, ...) fn(override_0, __VA_ARGS__)
#define child_1(fn, ...)
#define child_2(fn, ...)
#define child_3(fn, ...)
#define DT_INST_FOREACH_CHILD(n, fn) UTIL_CAT(count_child_, n)(fn)
#define count_child_0(fn) fn(override_0)
#define count_child_1(fn)
#define count_child_2(fn)
#define count_child_3(fn)
#define DT_INST_FOREACH_CHILD_SEP_VARGS(n, fn, sep, ...) DT_INST_FOREACH_CHILD_VARGS(n, fn, __VA_ARGS__)

struct device { int id; };
extern const struct device dev_0, dev_1, dev_2, dev_3, router;
#define DEVICE_DT_GET(node) (&node)
#define INPUT_EV_REL 2
#define INPUT_EV_ABS 3
#define INPUT_EV_KEY 1
#define INPUT_REL_X 0
#define INPUT_REL_Y 1
#define INPUT_REL_WHEEL 8
#define INPUT_REL_HWHEEL 6
#define INPUT_BTN_0 0x100
#define INPUT_BTN_1 0x101
#define INPUT_BTN_2 0x102
#define INPUT_BTN_3 0x103
#define INPUT_BTN_4 0x104
#define ZMK_HID_MOUSE_NUM_BUTTONS 5
#define ZMK_INPUT_PROC_CONTINUE 0
#define ZMK_INPUT_PROC_STOP 1
struct input_event { const struct device *dev; uint8_t type; uint16_t code; int32_t value; bool sync; };
struct zmk_input_processor_entry { const struct device *dev; uint32_t param1, param2; bool track_remainders; };
struct zmk_input_processor_state { uint8_t input_device_index; int16_t *remainder; };
#define ZMK_INPUT_PROCESSOR_ENTRY_AT_IDX(idx, node) {.dev = &router, .param1 = 0, .param2 = 0}
#define INPUT_CALLBACK_DEFINE(dev, callback) static void (*const registered_##callback)(struct input_event *) = callback
int zmk_input_processor_handle_event(const struct device *, struct input_event *, uint32_t, uint32_t,
                                     struct zmk_input_processor_state *);
bool zmk_keymap_layer_active(uint8_t layer);
void zmk_hid_mouse_movement_set(int16_t x, int16_t y);
void zmk_hid_mouse_scroll_set(int16_t x, int16_t y);
void zmk_hid_mouse_button_press(uint8_t button);
void zmk_hid_mouse_button_release(uint8_t button);
void zmk_endpoints_send_mouse_report(void);
struct k_spinlock { int unused; };
typedef int k_spinlock_key_t;
static inline int k_spin_lock(struct k_spinlock *p) { (void)p; return 0; }
static inline void k_spin_unlock(struct k_spinlock *p, int key) { (void)p; (void)key; }
typedef int (*settings_read_cb)(void *, void *, size_t);
int settings_save_one(const char *, const void *, size_t);
#define SETTINGS_STATIC_HANDLER_DEFINE(name, root, get, set, commit, export)                       \
    int fixture_load_trackball(const char *key, size_t len, settings_read_cb cb, void *arg) {       \
        return set(key, len, cb, arg);                                                            \
    }
