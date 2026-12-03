#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include <errno.h>

struct device { int unused; };
struct k_spinlock { int unused; };
typedef int k_spinlock_key_t;
#define K_SEM_DEFINE(name, initial, limit) int name = initial
#define K_MSEC(ms) (ms)
static int k_spin_lock(struct k_spinlock *lock) { return 0; }
static void k_spin_unlock(struct k_spinlock *lock, int key) {}
static void k_sem_reset(int *sem) { *sem = 0; }
static void k_sem_give(int *sem) { *sem = 1; }
static int k_sem_take(int *sem, int timeout);

static bool tx_enabled, in_callback, stalled;
static unsigned int blocked_callbacks;
static size_t capacity, available, written;
static char wire[4096];
static const struct device uart;
static int uart_irq_tx_ready(const struct device *dev) { return tx_enabled; }
static void uart_irq_tx_enable(const struct device *dev) { tx_enabled = true; }
static void uart_irq_tx_disable(const struct device *dev) { tx_enabled = false; }
static int uart_fifo_fill(const struct device *dev, const uint8_t *data, int len) {
    assert(in_callback); /* All CDC FIFO access must occur on its callback. */
    size_t count = (size_t)len < available ? (size_t)len : available;
    assert(written + count < sizeof(wire));
    memcpy(wire + written, data, count);
    written += count;
    available -= count;
    return count;
}

#include "../src/serial_tx.c"

static int k_sem_take(int *sem, int timeout) {
    if (stalled) return -EAGAIN;
    for (int i = 0; i < 4096 && !*sem; ++i) {
        available = blocked_callbacks ? 0 : capacity;
        if (blocked_callbacks) --blocked_callbacks;
        in_callback = true;
        zdkm_serial_tx_irq(&uart);
        in_callback = false;
    }
    assert(*sem);
    --*sem;
    return 0;
}

static void send(const char *line, size_t chunk) {
    written = 0;
    capacity = chunk;
    assert(zdkm_serial_send_line(&uart, line) == 0);
    assert(!tx_enabled);
    assert(written == strlen(line) + 1);
    assert(memcmp(wire, line, strlen(line)) == 0 && wire[written - 1] == '\n');
}

int main(void) {
    for (size_t chunk = 1; chunk <= 64; ++chunk) {
        blocked_callbacks = 3;
        send("OK ACTION 578 ZDKM マクロ 2", chunk);
        send("", chunk);
        char large[1456];
        memset(large, '7', sizeof(large) - 1);
        large[sizeof(large) - 1] = 0;
        send(large, chunk);
        send("OK UNLOCKED", chunk);
    }
    stalled = true;
    written = 0;
    assert(zdkm_serial_send_line(&uart, "abandoned") == -ETIMEDOUT);
    assert(!tx_enabled);
    /* A late callback must not read the previous sender's storage. */
    tx_enabled = true;
    in_callback = true;
    zdkm_serial_tx_irq(&uart);
    in_callback = false;
    assert(!tx_enabled && written == 0);
    stalled = false;
    send("OK ZDKM 1", 3);
    puts("Serial TX tests passed (partial FIFO, UTF-8, long frames, timeout/recovery)");
}
