#ifndef ZDKM_TRACKBALL_H
#define ZDKM_TRACKBALL_H

#include <stdbool.h>
#include <stdint.h>

#define ZDKM_TRACKBALL_POINTER 1
#define ZDKM_TRACKBALL_SCROLL 2
#define ZDKM_TRACKBALL_INVERT_X 1
#define ZDKM_TRACKBALL_INVERT_Y 2
#define ZDKM_TRACKBALL_SWAP_XY 4
#define ZDKM_TRACKBALL_INVERT_H 8
#define ZDKM_TRACKBALL_INVERT_V 16
#define ZDKM_TRACKBALL_RATIO_MAX 30

struct zdkm_trackball_settings {
    uint8_t move_mul;
    uint8_t move_div;
    uint8_t scroll_mul;
    uint8_t scroll_div;
    uint8_t flags;
};

static inline struct zdkm_trackball_settings zdkm_trackball_defaults(void) {
    return (struct zdkm_trackball_settings){1, 1, 1, 1, 0};
}

static inline bool zdkm_trackball_valid(const struct zdkm_trackball_settings *s, uint8_t mode) {
    return s->move_mul >= 1 && s->move_mul <= ZDKM_TRACKBALL_RATIO_MAX && s->move_div >= 1 && s->move_div <= ZDKM_TRACKBALL_RATIO_MAX &&
           s->scroll_mul >= 1 && s->scroll_mul <= ZDKM_TRACKBALL_RATIO_MAX && s->scroll_div >= 1 && s->scroll_div <= ZDKM_TRACKBALL_RATIO_MAX &&
           !(s->flags & ~31) &&
           ((mode & ZDKM_TRACKBALL_POINTER) ||
            (s->move_mul == 1 && s->move_div == 1 && !(s->flags & 7))) &&
           ((mode & ZDKM_TRACKBALL_SCROLL) ||
            (s->scroll_mul == 1 && s->scroll_div == 1 && !(s->flags & 24)));
}

/* Fractional counts survive between events. Wide arithmetic also handles INT32_MIN safely. */
static inline int32_t zdkm_trackball_scale(int32_t value, uint8_t mul, uint8_t div,
                                          bool invert, int32_t *remainder) {
    int64_t total = (int64_t)value * mul * (invert ? -1 : 1) + *remainder;
    int64_t scaled = total / div;
    *remainder = (int32_t)(total % div);
    /* The ZMK mouse report uses signed 16-bit movement values. Do not wrap at high speeds. */
    return scaled > 32767 ? 32767 : scaled < -32767 ? -32767 : (int32_t)scaled;
}

#endif
