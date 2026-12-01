#ifndef ZDKM_TRACKBALL_RUNTIME_H
#define ZDKM_TRACKBALL_RUNTIME_H

#include <stddef.h>
#include <zdkm/trackball.h>

struct zdkm_trackball_info {
    uint8_t id;
    uint8_t mode;
    const char *label;
    struct zdkm_trackball_settings saved;
    struct zdkm_trackball_settings current;
};

size_t zdkm_trackball_count(void);
int zdkm_trackball_get(size_t index, struct zdkm_trackball_info *info);
int zdkm_trackball_check(uint8_t id, const struct zdkm_trackball_settings *settings);
int zdkm_trackball_set(uint8_t id, const struct zdkm_trackball_settings *settings, bool persist);
int zdkm_trackball_revert(uint8_t id);

struct input_event;
void zdkm_trackball_begin(uint8_t id);
void zdkm_trackball_adjust(uint8_t id, struct input_event *event);
void zdkm_trackball_end(uint8_t id, bool sync);

#endif
