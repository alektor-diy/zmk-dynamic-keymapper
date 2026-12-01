#include <errno.h>
#include <string.h>
#include <zephyr/devicetree.h>
#include "trackball.h"
#include "runtime.h"

#define DT_DRV_COMPAT zdkm_input_processor_trackball

#if DT_HAS_COMPAT_STATUS_OKAY(DT_DRV_COMPAT)

#include <drivers/input_processor.h>
#include <zephyr/kernel.h>
#include <zephyr/settings/settings.h>
#include <zephyr/sys/printk.h>

BUILD_ASSERT(IS_ENABLED(CONFIG_ZMK_POINTING), "zdkm: trackball processors need CONFIG_ZMK_POINTING=y");

struct trackball_config {
    uint8_t id;
    uint8_t mode;
    const char *label;
};

struct trackball_data {
    struct zdkm_trackball_settings saved;
    struct zdkm_trackball_settings current;
    struct zdkm_trackball_settings report;
    uint32_t generation;
    uint32_t report_generation;
    int32_t remainders[4];
    bool report_open;
};

static struct k_spinlock trackball_lock;
static int trackball_init(const struct device *dev);
static int trackball_process(const struct device *dev, struct input_event *event,
                             uint32_t param1, uint32_t param2,
                             struct zmk_input_processor_state *state);
static const struct zmk_input_processor_driver_api trackball_api = {.handle_event = trackball_process};

#define DEFINE_PROCESSOR(n)                                                                        \
    BUILD_ASSERT(DT_INST_PROP(n, setting_id) >= 0 && DT_INST_PROP(n, setting_id) <= 255,               \
                 "zdkm: trackball setting-id must be 0-255");                                      \
    BUILD_ASSERT(sizeof(DT_INST_PROP(n, label)) > 1 && sizeof(DT_INST_PROP(n, label)) <= 101,          \
                 "zdkm: trackball label must be 1-100 UTF-8 bytes");                               \
    static const struct trackball_config config_##n = {                                            \
        .id = DT_INST_PROP(n, setting_id), .label = DT_INST_PROP(n, label),                          \
        .mode = DT_INST_ENUM_IDX(n, mode) + 1};                                                     \
    static struct trackball_data data_##n;                                                         \
    DEVICE_DT_INST_DEFINE(n, trackball_init, NULL, &data_##n, &config_##n, POST_KERNEL,                \
                          CONFIG_KERNEL_INIT_PRIORITY_DEFAULT, &trackball_api);
DT_INST_FOREACH_STATUS_OKAY(DEFINE_PROCESSOR)

#define PROCESSOR_DEVICE(n) DEVICE_DT_INST_GET(n),
static const struct device *const processors[] = {DT_INST_FOREACH_STATUS_OKAY(PROCESSOR_DEVICE)};

size_t zdkm_trackball_count(void) { return ARRAY_SIZE(processors); }

static const struct device *find_processor(uint8_t id) {
    for (size_t i = 0; i < ARRAY_SIZE(processors); ++i) {
        const struct trackball_config *config = processors[i]->config;
        if (config->id == id) return processors[i];
    }
    return NULL;
}

static int trackball_init(const struct device *dev) {
    const struct trackball_config *config = dev->config;
    struct trackball_data *data = dev->data;
    /* Duplicate IDs fail at compile time instead of sharing a flash record silently. */
    switch (config->id) {
#define UNIQUE_ID(n) case DT_INST_PROP(n, setting_id): break;
        DT_INST_FOREACH_STATUS_OKAY(UNIQUE_ID)
#undef UNIQUE_ID
    }
    data->saved = data->current = data->report = zdkm_trackball_defaults();
    return 0;
}

int zdkm_trackball_get(size_t index, struct zdkm_trackball_info *info) {
    if (index >= ARRAY_SIZE(processors)) return -ENOENT;
    const struct device *dev = processors[index];
    if (!device_is_ready(dev)) return -ENODEV;
    const struct trackball_config *config = dev->config;
    struct trackball_data *data = dev->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    *info = (struct zdkm_trackball_info){config->id, config->mode, config->label,
                                       data->saved, data->current};
    k_spin_unlock(&trackball_lock, key);
    return 0;
}

int zdkm_trackball_check(uint8_t id, const struct zdkm_trackball_settings *settings) {
    const struct device *dev = find_processor(id);
    if (!dev || !device_is_ready(dev)) return -EINVAL;
    const struct trackball_config *config = dev->config;
    return zdkm_trackball_valid(settings, config->mode) ? 0 : -EINVAL;
}

int zdkm_trackball_set(uint8_t id, const struct zdkm_trackball_settings *settings, bool persist) {
    if (zdkm_get_status() == ZDKM_LOADING) return -EBUSY;
    int err = zdkm_trackball_check(id, settings);
    if (err) return err;
    struct trackball_data *data = find_processor(id)->data;
    if (persist) {
        k_spinlock_key_t key = k_spin_lock(&trackball_lock);
        bool same = memcmp(&data->saved, settings, sizeof(*settings)) == 0;
        k_spin_unlock(&trackball_lock, key);
        if (!same) {
            char name[sizeof("zdkm_trackball/255")];
            snprintk(name, sizeof(name), "zdkm_trackball/%u", id);
            uint8_t record[] = {1, settings->move_mul, settings->move_div,
                                settings->scroll_mul, settings->scroll_div, settings->flags};
            err = settings_save_one(name, record, sizeof(record));
            if (err) return err;
        }
    }
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    data->current = *settings;
    if (persist) data->saved = *settings;
    ++data->generation;
    k_spin_unlock(&trackball_lock, key);
    return 0;
}

int zdkm_trackball_revert(uint8_t id) {
    if (zdkm_get_status() == ZDKM_LOADING) return -EBUSY;
    const struct device *dev = find_processor(id);
    if (!dev || !device_is_ready(dev)) return -EINVAL;
    struct trackball_data *data = dev->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    data->current = data->saved;
    ++data->generation;
    k_spin_unlock(&trackball_lock, key);
    return 0;
}

static int load_trackball(const char *name, size_t len, settings_read_cb read_cb, void *arg) {
    if (!name || !*name) return -ENOENT;
    unsigned int id = 0;
    for (const char *p = name; *p; ++p) {
        if (*p < '0' || *p > '9' || id > 25 || (id == 25 && *p > '5')) return -ENOENT;
        id = id * 10 + *p - '0';
    }
    if (!find_processor(id)) return -ENOENT;
    uint8_t record[6];
    if (len != sizeof(record) || read_cb(arg, record, len) != sizeof(record) || record[0] != 1)
        return -EINVAL;
    struct zdkm_trackball_settings settings = {record[1], record[2], record[3], record[4], record[5]};
    if (zdkm_trackball_check(id, &settings)) return -EINVAL;
    struct trackball_data *data = find_processor(id)->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    data->saved = data->current = settings;
    ++data->generation;
    k_spin_unlock(&trackball_lock, key);
    return 0;
}
SETTINGS_STATIC_HANDLER_DEFINE(zdkm_trackball, "zdkm_trackball", NULL, load_trackball, NULL, NULL);

static int trackball_process(const struct device *dev, struct input_event *event,
                             uint32_t param1, uint32_t param2,
                             struct zmk_input_processor_state *state) {
    ARG_UNUSED(param1);
    ARG_UNUSED(param2);
    ARG_UNUSED(state);
    const struct trackball_config *config = dev->config;
    struct trackball_data *data = dev->data;
    /* Hold the settings snapshot until the sensor report's sync event, so X and Y agree. */
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    if (!data->report_open) {
        data->report = data->current;
        if (data->report_generation != data->generation) {
            memset(data->remainders, 0, sizeof(data->remainders));
            data->report_generation = data->generation;
        }
    }
    data->report_open = !event->sync;
    const struct zdkm_trackball_settings *s = &data->report;
    if (event->type == INPUT_EV_REL) {
        if ((config->mode & ZDKM_TRACKBALL_POINTER) &&
            (event->code == INPUT_REL_X || event->code == INPUT_REL_Y)) {
            if (s->flags & ZDKM_TRACKBALL_SWAP_XY)
                event->code = event->code == INPUT_REL_X ? INPUT_REL_Y : INPUT_REL_X;
            bool y = event->code == INPUT_REL_Y;
            bool invert = s->flags & (y ? ZDKM_TRACKBALL_INVERT_Y : ZDKM_TRACKBALL_INVERT_X);
            event->value = zdkm_trackball_scale(event->value, s->move_mul, s->move_div,
                                                invert, &data->remainders[y]);
        } else if ((config->mode & ZDKM_TRACKBALL_SCROLL) &&
                   (event->code == INPUT_REL_HWHEEL || event->code == INPUT_REL_WHEEL)) {
            bool vertical = event->code == INPUT_REL_WHEEL;
            bool invert = s->flags & (vertical ? ZDKM_TRACKBALL_INVERT_V : ZDKM_TRACKBALL_INVERT_H);
            event->value = zdkm_trackball_scale(event->value, s->scroll_mul, s->scroll_div,
                                                invert, &data->remainders[2 + vertical]);
        }
    }
    k_spin_unlock(&trackball_lock, key);
    return ZMK_INPUT_PROC_CONTINUE;
}

#else

size_t zdkm_trackball_count(void) { return 0; }
int zdkm_trackball_get(size_t index, struct zdkm_trackball_info *info) {
    (void)index;
    (void)info;
    return -ENOENT;
}
int zdkm_trackball_check(uint8_t id, const struct zdkm_trackball_settings *settings) {
    (void)id;
    (void)settings;
    return -EINVAL;
}
int zdkm_trackball_set(uint8_t id, const struct zdkm_trackball_settings *settings, bool persist) {
    (void)id;
    (void)settings;
    (void)persist;
    return -EINVAL;
}
int zdkm_trackball_revert(uint8_t id) {
    (void)id;
    return -EINVAL;
}

#endif
