#include "macro-platform.h"
#include "../src/macro.c"
#include <stdio.h>

static int read_record(void *arg, void *data, size_t len) {
    memcpy(data, arg, len);
    return len;
}

static int short_read(void *arg, void *data, size_t len) {
    memcpy(data, arg, len - 1);
    return len - 1;
}

int main(void) {
    struct zdkm_macro macro = {.count = 128, .interval_ms = 500};
    for (size_t i = 0; i < macro.count; ++i) macro.steps[i] = 4 + i % 20;
    assert(zdkm_macro_save(0, &macro) == 0);
    assert(saved_len == 516 && saved_record[0] == 3);
    memset(macros, 0, sizeof(macros));
    assert(load_macro("0", saved_len, read_record, saved_record) == 0);
    struct zdkm_macro loaded;
    assert(zdkm_macro_get(0, &loaded) == 0);
    assert(loaded.count == 128 && loaded.interval_ms == 500);
    assert(memcmp(loaded.steps, macro.steps, sizeof(macro.steps)) == 0);
    struct zmk_behavior_binding binding = {.param1 = 0};
    struct zmk_behavior_binding_event event = {0};
    macro_pressed(&binding, event);
    /* Editing while playing leaves the running snapshot intact. */
    macro.count = 1;
    macro.interval_ms = 50;
    assert(zdkm_macro_save(0, &macro) == 0);
    for (int i = 0; i < 128; ++i) {
        play_step(NULL);
        assert(last_pressed && scheduled_ms == 20);
        play_step(NULL);
        assert(!last_pressed && scheduled_ms == 500);
    }
    play_step(NULL);
    assert(!running && invocations == 256);
    /* Legacy records retain the old 20ms release-to-next-step delay. */
    for (int version = 1; version <= 2; ++version) {
        uint8_t record[] = {version, 1, 4, 0, 0, 0};
        assert(load_macro("1", version == 1 ? 5 : 6, read_record, record) == 0);
        assert(zdkm_macro_get(1, &loaded) == 0);
        assert(loaded.count == 1 && loaded.steps[0] == 4 && loaded.interval_ms == 20);
    }
    macro.count = 129;
    assert(zdkm_macro_save(0, &macro) == -EINVAL);
    macro.count = 128;
    for (int i = 0; i < 64; ++i) {
        macro.steps[i] = (ZDKM_MACRO_PRESS << 16) | (4 + i);
        macro.steps[64 + i] = (ZDKM_MACRO_RELEASE << 16) | (4 + i);
    }
    assert(zdkm_macro_save(3, &macro) == 0);
    macro.steps[127] = (ZDKM_MACRO_RELEASE << 16) | 4;
    assert(zdkm_macro_save(3, &macro) == -EINVAL);
    /* A modified key must be released with the same modifiers; no tap while held. */
    macro.count = 2;
    macro.steps[0] = ((uint32_t)ZDKM_MACRO_PRESS << 30) | ZDKM_PACKED_KEY | (1 << 16) | 4;
    macro.steps[1] = (ZDKM_MACRO_RELEASE << 16) | 4;
    assert(zdkm_macro_save(3, &macro) == -EINVAL);
    macro.steps[1] = ((uint32_t)ZDKM_MACRO_RELEASE << 30) | ZDKM_PACKED_KEY | (1 << 16) | 4;
    assert(zdkm_macro_save(3, &macro) == 0);
    macro.count = 3;
    macro.steps[2] = macro.steps[1];
    macro.steps[1] = 4;
    assert(zdkm_macro_save(3, &macro) == -EINVAL);
    macro.count = 1;
    macro.steps[0] = 4;
    macro.interval_ms = 5001;
    assert(zdkm_macro_save(0, &macro) == -EINVAL);
    macro.interval_ms = 0;
    assert(zdkm_macro_save(0, &macro) == 0);
    macro_pressed(&binding, event);
    play_step(NULL);
    assert(scheduled_ms == 20);
    play_step(NULL);
    assert(scheduled_ms == 0);
    play_step(NULL);
    macro.interval_ms = 5000;
    macro.steps[0] = (ZDKM_MACRO_WAIT << 16) | 700;
    assert(zdkm_macro_save(0, &macro) == 0);
    macro_pressed(&binding, event);
    play_step(NULL);
    assert(scheduled_ms == 700); /* WAIT replaces the shared interval. */
    play_step(NULL);
    storage_error = -EIO;
    macro.steps[0] = 4;
    assert(zdkm_macro_save(0, &macro) == -EIO);
    assert(zdkm_macro_get(0, &loaded) == 0 && loaded.steps[0] != 4);
    storage_error = 0;
    macro.count = 0;
    assert(zdkm_macro_save(0, &macro) == 0 && saved_len == 0);
    uint8_t truncated[] = {3, 1, 20, 0, 4};
    load_macro("2", sizeof(truncated), read_record, truncated);
    assert(zdkm_macro_get(2, &loaded) == -EBADMSG);
    /* Boot/reload with every slot full uses the same bounded scratch space. */
    macro.count = 128;
    macro.interval_ms = 250;
    for (int i = 0; i < 128; ++i) macro.steps[i] = 4 + i % 26;
    assert(zdkm_macro_save(0, &macro) == 0);
    for (int i = 0; i < ZDKM_MACRO_SLOTS; ++i) {
        char slot[] = {'0' + i, 0};
        load_macro(slot, saved_len, read_record, saved_record);
        assert(zdkm_macro_get(i, &loaded) == 0);
        assert(loaded.count == 128 && loaded.interval_ms == 250);
        assert(memcmp(loaded.steps, macro.steps, sizeof(macro.steps)) == 0);
    }
    load_macro("2", saved_len, short_read, saved_record);
    assert(zdkm_macro_get(2, &loaded) == -EBADMSG);
    load_macro("2", saved_len, read_record, saved_record);
    assert(zdkm_macro_get(2, &loaded) == 0 && loaded.count == 128);
    printf("Macro tests passed; struct=%zu, slots+snapshot=%zu bytes\n",
           sizeof(struct zdkm_macro), sizeof(macros) + sizeof(playing));
}
