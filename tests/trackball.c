#include <assert.h>
#include <limits.h>
#include <zdkm/trackball.h>

int main(void) {
    struct zdkm_trackball_settings settings = zdkm_trackball_defaults();
    assert(zdkm_trackball_valid(&settings, 1));
    assert(zdkm_trackball_valid(&settings, 2));
    settings.flags = ZDKM_TRACKBALL_INVERT_X;
    assert(zdkm_trackball_valid(&settings, 1));
    assert(!zdkm_trackball_valid(&settings, 2));
    settings.flags = ZDKM_TRACKBALL_INVERT_V;
    assert(!zdkm_trackball_valid(&settings, 1));
    assert(zdkm_trackball_valid(&settings, 2));
    settings.move_div = 0;
    assert(!zdkm_trackball_valid(&settings, 3));
    settings = zdkm_trackball_defaults();
    settings.scroll_mul = ZDKM_TRACKBALL_RATIO_MAX + 1;
    assert(!zdkm_trackball_valid(&settings, 3));

    /* Every tenth through 3.0 is representable without approximation. */
    for (int numerator = 1; numerator <= 30; ++numerator) {
        settings = (struct zdkm_trackball_settings){numerator, 10, numerator, 10, 0};
        assert(zdkm_trackball_valid(&settings, 3));
        for (int direction = -1; direction <= 1; direction += 2) {
            int32_t fraction = 0, sum = 0;
            for (int i = 0; i < 10; ++i)
                sum += zdkm_trackball_scale(direction, numerator, 10, false, &fraction);
            assert(sum == direction * numerator);
            assert(fraction == 0);
        }
    }
    /* Small slow movements must accumulate instead of disappearing, in either direction. */
    for (int direction = -1; direction <= 1; direction += 2) {
        for (int divisor = 1; divisor <= ZDKM_TRACKBALL_RATIO_MAX; ++divisor) {
            int32_t remainder = 0;
            int32_t sum = 0;
            for (int i = 0; i < 160; ++i)
                sum += zdkm_trackball_scale(direction, 3, divisor, false, &remainder);
            assert(sum * divisor + remainder == direction * 480);
        }
    }
    int32_t remainder = 0;
    assert(zdkm_trackball_scale(9, 3, 2, true, &remainder) == -13);
    assert(remainder == -1);
    assert(zdkm_trackball_scale(-9, 3, 2, true, &remainder) == 13);
    assert(remainder == 0);
    assert(zdkm_trackball_scale(INT32_MAX, 16, 1, false, &remainder) == 32767);
    assert(zdkm_trackball_scale(INT32_MIN, 16, 1, true, &remainder) == 32767);
    assert(zdkm_trackball_scale(INT32_MIN, 16, 1, false, &remainder) == -32767);
    /* Remainders are per axis; activity on another axis cannot consume a fractional count. */
    int32_t x = 0, y = 0;
    assert(zdkm_trackball_scale(1, 1, 2, false, &x) == 0);
    assert(zdkm_trackball_scale(1, 1, 2, false, &y) == 0);
    assert(zdkm_trackball_scale(1, 1, 2, false, &x) == 1);
    assert(y == 1);
    return 0;
}
