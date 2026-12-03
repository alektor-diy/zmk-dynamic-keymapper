import assert from "node:assert/strict";
import { test } from "node:test";
import { SerialDevice } from "../docs/serial.js";

function fakePort(signals = async () => {}) {
  const calls = [];
  const port = {
    readable: { getReader: () => ({ cancel: async () => calls.push("cancel read"),
      releaseLock: () => calls.push("release reader") }) },
    writable: { getWriter: () => ({ abort: async () => calls.push("abort write"),
      releaseLock: () => calls.push("release writer") }) },
    setSignals: async () => { calls.push("signals"); await signals(); },
    close: async () => calls.push("close port"),
  };
  return { device: new SerialDevice(port), calls };
}

test("disconnect stops streams before the USB control request, and closes once", async () => {
  const { device, calls } = fakePort();
  const first = device.close();
  assert.equal(device.close(), first);
  await first;
  assert.deepEqual(calls, ["cancel read", "abort write", "release reader", "release writer", "signals", "close port"]);
});

test("a hung USB control request cannot leave disconnect pending forever", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finishSignals;
  const { device, calls } = fakePort(() => new Promise(resolve => { finishSignals = resolve; }));
  const result = assert.rejects(device.close(), /USB ケーブルを抜き差し/);
  await new Promise(setImmediate);
  assert.ok(calls.includes("abort write") && calls.includes("signals"));
  t.mock.timers.tick(1500);
  await result;
  finishSignals();
  await new Promise(setImmediate);
  assert.ok(!calls.includes("close port"), "expired cleanup must not close a later connection");
});

test("a hung stream cancellation is bounded as well", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { device, calls } = fakePort();
  device.reader.cancel = () => new Promise(() => {});
  const result = assert.rejects(device.close(), /切断が完了しません/);
  t.mock.timers.tick(1500);
  await result;
  assert.deepEqual(calls, ["abort write"]);
});
