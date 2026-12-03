/* Minimal host platform for exercising the production macro implementation. */
#include <assert.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#define ZDKM_RUNTIME_H
#define ZDKM_PACKED_KEY UINT32_C(0x10000000)
#define ZDKM_KEY_PAYLOAD UINT32_C(0x3fffffff)
#define ARRAY_SIZE(a) (sizeof(a) / sizeof((a)[0]))
#define BIT(n) (1u << (n))
#define LOG_MODULE_DECLARE(...)
#define LOG_ERR(...) ((void)0)
#define K_FOREVER 0
#define K_NO_WAIT 0
#define K_MSEC(ms) (ms)
#define K_MUTEX_DEFINE(name) int name
#define k_mutex_lock(...) ((void)0)
#define k_mutex_unlock(...) ((void)0)
#define SETTINGS_STATIC_HANDLER_DEFINE(...)
#define BEHAVIOR_DT_INST_DEFINE(...)
#define DEVICE_DT_NAME(...) "kp"
#define ZMK_BEHAVIOR_OPAQUE 0
#define BEHAVIOR_PARAMETER_VALUE_TYPE_RANGE 0
enum zdkm_status { ZDKM_LOADING, ZDKM_ACTIVE };
static enum zdkm_status zdkm_get_status(void) { return ZDKM_ACTIVE; }
struct zmk_behavior_binding { const char *behavior_dev; uint32_t param1; };
struct zmk_behavior_binding_event { int64_t timestamp; };
struct behavior_parameter_value_metadata {
    const char *display_name;
    int type;
    struct { int min, max; } range;
};
struct behavior_parameter_metadata_set {
    size_t param1_values_len;
    const struct behavior_parameter_value_metadata *param1_values;
};
struct behavior_parameter_metadata {
    size_t sets_len;
    const struct behavior_parameter_metadata_set *sets;
};
struct behavior_driver_api {
    int (*binding_pressed)(struct zmk_behavior_binding *, struct zmk_behavior_binding_event);
    int (*binding_released)(struct zmk_behavior_binding *, struct zmk_behavior_binding_event);
    const struct behavior_parameter_metadata *parameter_metadata;
};
static uint32_t zdkm_key_binding(uint32_t key) {
    if (key >= 4 && key <= 255) return 0x70000 | key;
    if ((key & 0xff000000) == ZDKM_PACKED_KEY && (key & 0xffff) >= 4 && (key & 0xffff) <= 255) {
        return 0x70000 | (key & 0xffff) | ((key >> 16 & 0xff) << 24);
    }
    return 0;
}
static bool zdkm_key_supported(uint32_t key) { return zdkm_key_binding(key) != 0; }
static bool zdkm_is_bluetooth_action(uint32_t key) { return false; }
static bool zdkm_bluetooth_binding(uint32_t key, struct zmk_behavior_binding *binding) { return false; }
static int invocations;
static bool last_pressed;
static int zmk_behavior_invoke_binding(struct zmk_behavior_binding *binding,
                                     struct zmk_behavior_binding_event event, bool pressed) {
    ++invocations;
    last_pressed = pressed;
    return 0;
}
typedef int atomic_t;
static void atomic_clear(atomic_t *value) { *value = 0; }
static bool atomic_cas(atomic_t *value, int old, int next) {
    if (*value != old) return false;
    *value = next;
    return true;
}
struct k_work { int unused; };
struct k_work_delayable { struct k_work work; void (*handler)(struct k_work *); };
#define K_WORK_DELAYABLE_DEFINE(name, fn) struct k_work_delayable name = {.handler = fn}
static int scheduled_ms;
static void k_work_reschedule(struct k_work_delayable *work, int delay) { scheduled_ms = delay; }
static int64_t k_uptime_get(void) { return 0; }
typedef int (*settings_read_cb)(void *, void *, size_t);
static uint8_t saved_record[1024];
static size_t saved_len;
static int storage_error;
static int settings_save_one(const char *key, const void *record, size_t len) {
    if (storage_error) return storage_error;
    memcpy(saved_record, record, len);
    saved_len = len;
    return 0;
}
static int settings_delete(const char *key) { saved_len = 0; return storage_error; }
static void sys_put_le16(uint16_t v, uint8_t *p) { p[0] = v; p[1] = v >> 8; }
static uint16_t sys_get_le16(const uint8_t *p) { return p[0] | (uint16_t)p[1] << 8; }
static uint32_t sys_get_le24(const uint8_t *p) { return sys_get_le16(p) | (uint32_t)p[2] << 16; }
static uint32_t sys_get_le32(const uint8_t *p) { return sys_get_le24(p) | (uint32_t)p[3] << 24; }
static void sys_put_le32(uint32_t v, uint8_t *p) {
    sys_put_le16(v, p);
    sys_put_le16(v >> 16, p + 2);
}
