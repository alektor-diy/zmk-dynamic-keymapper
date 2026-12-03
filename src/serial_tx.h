#ifndef ZDKM_SERIAL_TX_H
#define ZDKM_SERIAL_TX_H

#include <zephyr/device.h>

/* One serial worker owns sends. Call irq() only from the UART callback. */
int zdkm_serial_send_line(const struct device *uart, const char *line);
void zdkm_serial_tx_irq(const struct device *uart);

#endif
