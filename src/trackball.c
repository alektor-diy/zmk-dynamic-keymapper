#include <errno.h>
#include <string.h>
#include "trackball.h"
#include "runtime.h"
#include "trackball_listeners.h"

#define DT_DRV_COMPAT zmk_input_listener
#define COUNT_PHYSICAL(n) COND_CODE_1(ZDKM_PHYSICAL_LISTENER(n), (+1), ())
#define PHYSICAL_LISTENER_COUNT (0 DT_INST_FOREACH_STATUS_OKAY(COUNT_PHYSICAL))

#if IS_ENABLED(CONFIG_ZMK_INPUT_LISTENER) && PHYSICAL_LISTENER_COUNT > 0

#include <zephyr/input/input.h>
#include <zephyr/kernel.h>
#include <zephyr/settings/settings.h>

#define SETTINGS_ROOT "zdkm_trackball_auto"
#define DEFAULT_SETTINGS {1, 1, 1, 1, 0}

struct trackball_data {
    struct zdkm_trackball_settings saved;
    struct zdkm_trackball_settings current;
    struct zdkm_trackball_settings report;
    uint32_t generation;
    uint32_t report_generation;
    int32_t remainders[4];
    bool report_open;
};

struct trackball_config {
    uint8_t id;
    const char *path;
    const char *settings_key;
    struct trackball_data *data;
};

static struct k_spinlock trackball_lock;

#define DEFINE_LISTENER(n)                                                                         \
    COND_CODE_1(ZDKM_PHYSICAL_LISTENER(n),                                                          \
        (BUILD_ASSERT(n <= UINT8_MAX, "zdkm: too many pointing listeners");                         \
         static struct trackball_data data_##n = {.saved = DEFAULT_SETTINGS,                       \
             .current = DEFAULT_SETTINGS, .report = DEFAULT_SETTINGS};), ())
DT_INST_FOREACH_STATUS_OKAY(DEFINE_LISTENER)

#define LISTENER_ENTRY(n)                                                                          \
    COND_CODE_1(ZDKM_PHYSICAL_LISTENER(n),                                                          \
        ({.id = n, .path = DT_NODE_PATH(DT_DRV_INST(n)),                                            \
          .settings_key = SETTINGS_ROOT DT_NODE_PATH(DT_DRV_INST(n)), .data = &data_##n},), ())
static const struct trackball_config listeners[] = {DT_INST_FOREACH_STATUS_OKAY(LISTENER_ENTRY)};

size_t zdkm_trackball_count(void) { return ARRAY_SIZE(listeners); }

static const struct trackball_config *find_listener(uint8_t id) {
    for (size_t i = 0; i < ARRAY_SIZE(listeners); ++i) {
        if (listeners[i].id == id) return &listeners[i];
    }
    return NULL;
}

int zdkm_trackball_get(size_t index, struct zdkm_trackball_info *info) {
    if (index >= ARRAY_SIZE(listeners)) return -ENOENT;
    const struct trackball_config *config = &listeners[index];
    struct trackball_data *data = config->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    *info = (struct zdkm_trackball_info){config->id, ZDKM_TRACKBALL_POINTER | ZDKM_TRACKBALL_SCROLL,
                                       config->path, data->saved, data->current};
    k_spin_unlock(&trackball_lock, key);
    return 0;
}

int zdkm_trackball_check(uint8_t id, const struct zdkm_trackball_settings *settings) {
    return find_listener(id) && zdkm_trackball_valid(settings, 3) ? 0 : -EINVAL;
}

int zdkm_trackball_set(uint8_t id, const struct zdkm_trackball_settings *settings, bool persist) {
    if (zdkm_get_status() == ZDKM_LOADING) return -EBUSY;
    int err = zdkm_trackball_check(id, settings);
    if (err) return err;
    const struct trackball_config *config = find_listener(id);
    struct trackball_data *data = config->data;
    if (persist) {
        k_spinlock_key_t key = k_spin_lock(&trackball_lock);
        bool same = memcmp(&data->saved, settings, sizeof(*settings)) == 0;
        k_spin_unlock(&trackball_lock, key);
        if (!same) {
            uint8_t record[] = {1, settings->move_mul, settings->move_div,
                               settings->scroll_mul, settings->scroll_div, settings->flags};
            err = settings_save_one(config->settings_key, record, sizeof(record));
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
    const struct trackball_config *config = find_listener(id);
    if (!config) return -EINVAL;
    struct trackball_data *data = config->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    data->current = data->saved;
    ++data->generation;
    k_spin_unlock(&trackball_lock, key);
    return 0;
}

static int load_trackball(const char *name, size_t len, settings_read_cb read_cb, void *arg) {
    if (!name || !*name) return -ENOENT;
    const struct trackball_config *config = NULL;
    for (size_t i = 0; i < ARRAY_SIZE(listeners); ++i) {
        if (strcmp(name, listeners[i].path + 1) == 0) {
            config = &listeners[i];
            break;
        }
    }
    if (!config) return -ENOENT;
    uint8_t record[6];
    if (len != sizeof(record) || read_cb(arg, record, len) != sizeof(record) || record[0] != 1)
        return -EINVAL;
    struct zdkm_trackball_settings settings = {record[1], record[2], record[3], record[4], record[5]};
    if (zdkm_trackball_check(config->id, &settings)) return -EINVAL;
    struct trackball_data *data = config->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    data->saved = data->current = settings;
    ++data->generation;
    k_spin_unlock(&trackball_lock, key);
    return 0;
}
SETTINGS_STATIC_HANDLER_DEFINE(zdkm_trackball, SETTINGS_ROOT, NULL, load_trackball, NULL, NULL);

void zdkm_trackball_begin(uint8_t id) {
    const struct trackball_config *config = find_listener(id);
    if (!config) return;
    struct trackball_data *data = config->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    if (!data->report_open) {
        data->report = data->current;
        if (data->report_generation != data->generation) {
            memset(data->remainders, 0, sizeof(data->remainders));
            data->report_generation = data->generation;
        }
    }
    k_spin_unlock(&trackball_lock, key);
}

void zdkm_trackball_end(uint8_t id, bool sync) {
    const struct trackball_config *config = find_listener(id);
    if (!config) return;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    config->data->report_open = !sync;
    k_spin_unlock(&trackball_lock, key);
}

void zdkm_trackball_adjust(uint8_t id, struct input_event *event) {
    const struct trackball_config *config = find_listener(id);
    if (!config || event->type != INPUT_EV_REL) return;
    struct trackball_data *data = config->data;
    k_spinlock_key_t key = k_spin_lock(&trackball_lock);
    const struct zdkm_trackball_settings *s = &data->report;
    if (event->code == INPUT_REL_X || event->code == INPUT_REL_Y) {
        if (s->flags & ZDKM_TRACKBALL_SWAP_XY)
            event->code = event->code == INPUT_REL_X ? INPUT_REL_Y : INPUT_REL_X;
        bool y = event->code == INPUT_REL_Y;
        bool invert = s->flags & (y ? ZDKM_TRACKBALL_INVERT_Y : ZDKM_TRACKBALL_INVERT_X);
        event->value = zdkm_trackball_scale(event->value, s->move_mul, s->move_div,
                                           invert, &data->remainders[y]);
    } else if (event->code == INPUT_REL_HWHEEL || event->code == INPUT_REL_WHEEL) {
        bool vertical = event->code == INPUT_REL_WHEEL;
        bool invert = s->flags & (vertical ? ZDKM_TRACKBALL_INVERT_V : ZDKM_TRACKBALL_INVERT_H);
        event->value = zdkm_trackball_scale(event->value, s->scroll_mul, s->scroll_div,
                                           invert, &data->remainders[2 + vertical]);
    }
    k_spin_unlock(&trackball_lock, key);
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
void zdkm_trackball_begin(uint8_t id) { (void)id; }
void zdkm_trackball_end(uint8_t id, bool sync) { (void)id; (void)sync; }
void zdkm_trackball_adjust(uint8_t id, struct input_event *event) { (void)id; (void)event; }

#endif
