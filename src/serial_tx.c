#include <errno.h>
#include <string.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/kernel.h>
#include "serial_tx.h"

#define TX_TIMEOUT_MS 1000

K_SEM_DEFINE(zdkm_tx_done, 0, 1);
static struct k_spinlock tx_lock;
static const char *tx_line;
static size_t tx_length;
static size_t tx_offset;

void zdkm_serial_tx_irq(const struct device *uart) {
    if (!uart_irq_tx_ready(uart)) return;
    k_spinlock_key_t key = k_spin_lock(&tx_lock);
    if (tx_line) {
        if (tx_offset < tx_length) {
            int sent = uart_fifo_fill(uart, (const uint8_t *)tx_line + tx_offset,
                                      tx_length - tx_offset);
            if (sent > 0) tx_offset += sent;
        }
        if (tx_offset == tx_length) {
            static const uint8_t newline = '\n';
            if (uart_fifo_fill(uart, &newline, 1) == 1) {
                tx_line = NULL;
                uart_irq_tx_disable(uart);
                k_sem_give(&zdkm_tx_done);
            }
        }
    } else {
        uart_irq_tx_disable(uart);
    }
    k_spin_unlock(&tx_lock, key);
}

int zdkm_serial_send_line(const struct device *uart, const char *line) {
    /* CDC ACM's ring buffer is drained on its USB workqueue. Feeding it via
     * poll_out() from a different thread can race that drain; poll_out also
     * discards old bytes when full. Keep FIFO access in the UART callback. */
    k_sem_reset(&zdkm_tx_done);
    k_spinlock_key_t key = k_spin_lock(&tx_lock);
    tx_line = line;
    tx_length = strlen(line);
    tx_offset = 0;
    uart_irq_tx_enable(uart);
    k_spin_unlock(&tx_lock, key);
    int err = k_sem_take(&zdkm_tx_done, K_MSEC(TX_TIMEOUT_MS));
    if (err) {
        key = k_spin_lock(&tx_lock);
        uart_irq_tx_disable(uart);
        tx_line = NULL;
        k_spin_unlock(&tx_lock, key);
        return -ETIMEDOUT;
    }
    return 0;
}
