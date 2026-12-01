#include "trackball-platform.h"
#include "../src/runtime.h"
#include "../src/trackball_listener.c"

const struct device dev_0 = {0}, dev_1 = {1}, dev_2 = {2}, dev_3 = {3}, router = {4};
static bool key_mode, scroll_mode, layer_active;
static int processor_calls, keys, reports, writes, write_error;
static int16_t move_x, move_y, scroll_x, scroll_y, last_x, last_y, last_h, last_v;
static char saved_key[128];
static uint8_t saved_record[6];
static enum zdkm_status status = ZDKM_ACTIVE;
enum zdkm_status zdkm_get_status(void) { return status; }
bool zmk_keymap_layer_active(uint8_t layer) { return layer == 1 && layer_active; }
int zmk_input_processor_handle_event(const struct device *dev, struct input_event *event,
                                     uint32_t p1, uint32_t p2, struct zmk_input_processor_state *state) {
    (void)dev; (void)p1; (void)p2;
    assert(state->input_device_index < 2);
    ++processor_calls;
    if (key_mode) { ++keys; return ZMK_INPUT_PROC_STOP; }
    if (scroll_mode && event->type == INPUT_EV_REL) {
        if (event->code == INPUT_REL_X) event->code = INPUT_REL_HWHEEL;
        else if (event->code == INPUT_REL_Y) event->code = INPUT_REL_WHEEL;
    }
    return 0;
}
void zmk_hid_mouse_movement_set(int16_t x, int16_t y) { move_x = x; move_y = y; }
void zmk_hid_mouse_scroll_set(int16_t x, int16_t y) { scroll_x = x; scroll_y = y; }
void zmk_hid_mouse_button_press(uint8_t button) { (void)button; }
void zmk_hid_mouse_button_release(uint8_t button) { (void)button; }
void zmk_endpoints_send_mouse_report(void) {
    ++reports; last_x = move_x; last_y = move_y; last_h = scroll_x; last_v = scroll_y;
}
int settings_save_one(const char *key, const void *value, size_t len) {
    if (write_error) return write_error;
    assert(len == 6); ++writes; strcpy(saved_key, key); memcpy(saved_record, value, len); return 0;
}
#if !NO_PHYSICAL && !NO_LISTENERS
int fixture_load_trackball(const char *, size_t, settings_read_cb, void *);
static int read_record(void *value, void *out, size_t len) { memcpy(out, value, len); return (int)len; }
static void input(int side, uint16_t code, int32_t value, bool sync) {
    struct input_event event = {side ? &dev_1 : &dev_0, INPUT_EV_REL, code, value, sync};
    if (side) registered_zdkm_input_handler_1(&event);
    else registered_zdkm_input_handler_0(&event);
    assert(event.code == code && event.value == value); /* No changes leak to another listener. */
}
#endif

int main(void) {
    struct zdkm_trackball_info info;
#if NO_LISTENERS
    assert(zdkm_trackball_count() == 0);
    assert(zdkm_trackball_get(0, &info) == -ENOENT);
#elif NO_PHYSICAL
    assert(zdkm_trackball_count() == 0);
    assert(zdkm_trackball_get(0, &info) == -ENOENT);
    struct input_event event = {&dev_2, INPUT_EV_REL, INPUT_REL_X, 7, true};
    registered_input_handler_2(&event);
    assert(last_x == 7);
    /* References also verify that emulation callbacks for 0/1 remain registered. */
    assert(registered_input_handler_0 && registered_input_handler_1);
#else
    assert(zdkm_trackball_count() == 2); /* Excludes emulated and disabled input devices. */
    assert(zdkm_trackball_get(0, &info) == 0 && info.id == 0 && info.mode == 3);
    assert(strcmp(info.label, "/left") == 0);
    assert(zdkm_trackball_get(1, &info) == 0 && info.id == 1);
    assert(strcmp(info.label, "/split/right") == 0);
    input(0, INPUT_REL_X, 5, true); assert(last_x == 5 && processor_calls == 1);
    struct zdkm_trackball_settings next = {2, 1, 1, 2, 5};
    assert(zdkm_trackball_set(0, &next, false) == 0 && writes == 0);
    input(0, INPUT_REL_X, 3, false);
    assert(zdkm_trackball_set(0, &(struct zdkm_trackball_settings){4, 1, 1, 1, 0}, false) == 0);
    input(0, INPUT_REL_Y, 4, true); assert(last_x == -8 && last_y == 6);
    input(0, INPUT_REL_X, 3, true); assert(last_x == 12);
    input(1, INPUT_REL_X, 3, true); assert(last_x == 3); /* Independent split-side settings. */
    key_mode = true; int previous = reports;
    input(0, INPUT_REL_Y, 100, true); assert(keys == 1 && reports == previous);
    key_mode = false;
    assert(zdkm_trackball_set(0, &next, true) == 0 && writes == 1);
    assert(strcmp(saved_key, "zdkm_trackball_auto/left") == 0);
    assert(zdkm_trackball_set(0, &next, true) == 0 && writes == 1);
    scroll_mode = true; layer_active = true; previous = processor_calls;
    input(0, INPUT_REL_Y, 1, true); assert(last_v == 0 && processor_calls == previous + 1);
    input(0, INPUT_REL_Y, 1, true); assert(last_v == 1); /* Adjustment follows layer override. */
    scroll_mode = false; layer_active = false;
    assert(zdkm_trackball_set(0, &(struct zdkm_trackball_settings){1, 2, 1, 1, 0}, false) == 0);
    input(0, INPUT_REL_X, 1, true); assert(last_x == 0);
    assert(zdkm_trackball_revert(0) == 0);
    input(0, INPUT_REL_X, 1, true); assert(last_y == 2); /* Clears old fractional counts. */
    write_error = -EIO;
    assert(zdkm_trackball_set(0, &(struct zdkm_trackball_settings){4, 1, 1, 1, 0}, true) == -EIO);
    assert(zdkm_trackball_get(0, &info) == 0 && info.saved.move_mul == 2);
    write_error = 0;
    uint8_t stored[] = {1, 3, 2, 1, 1, 0};
    assert(fixture_load_trackball("split/right", 6, read_record, stored) == 0);
    input(1, INPUT_REL_X, 2, true); assert(last_x == 3);
    assert(fixture_load_trackball("unknown", 6, read_record, stored) == -ENOENT);
    stored[0] = 99; assert(fixture_load_trackball("left", 6, read_record, stored) == -EINVAL);
    status = ZDKM_LOADING; assert(zdkm_trackball_set(0, &next, false) == -EBUSY);
    struct input_event event = {&dev_2, INPUT_EV_REL, INPUT_REL_X, 7, true};
    registered_input_handler_2(&event); assert(last_x == 7); /* Mouse keys stay untouched. */
#endif
    return 0;
}
