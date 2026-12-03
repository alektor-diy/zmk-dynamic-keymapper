import assert from "node:assert/strict";
import { test } from "node:test";
import { SerialDevice, ConnectionError } from "../docs/serial.js";
import { DemoDevice } from "../docs/demo.js";
import { captureBackup, planRestore } from "../docs/backup.js";

function serial(...lines) {
  const device = Object.create(SerialDevice.prototype);
  device.encoder = new TextEncoder();
  device.sent = [];
  device.writer = { write: async bytes => device.sent.push(new TextDecoder().decode(bytes).trim()) };
  device.withTimeout = async operation => operation();
  device.readLine = async () => {
    assert.ok(lines.length, "unexpected protocol request");
    return lines.shift();
  };
  return device;
}

test("USB failures identify the unanswered read request", async () => {
  const device = serial();
  device.withTimeout = async () => { throw new ConnectionError("No response"); };
  await assert.rejects(device.request("BEHAVIOR 17", ["BEHAVIOR"], null), error =>
    error instanceof ConnectionError && error.message.includes("BEHAVIOR 17") && error.cause.message === "No response");
  const malformed = serial("OK WRONG");
  await assert.rejects(malformed.request("UNLOCKKEYS 2", ["UNLOCKKEYS"], 1), /UNLOCKKEYS 2/);
});

test("USB failure diagnostics do not expose session tokens or written settings", async () => {
  const device = serial();
  device.withTimeout = async () => { throw new ConnectionError("No response"); };
  const token = "0123456789abcdef0123456789abcdef";
  for (const command of [`SESSIONAUTH ${token}`, `ARMSESSION ${token}`,
    `WRITE ${token} MACROSET2 0 500 1 123456789`, "LAYERSET 2 736563726574"]) {
    await assert.rejects(device.request(command, ["SAVED"]), error =>
      !error.message.includes(token) && !error.message.includes("123456789") && !error.message.includes("736563726574"));
  }
});

test("128-step capabilities and interval support are negotiated separately", async () => {
  const device = serial("OK FEATURES 12 8 128 1 2", "OK MACROCONFIG 5000", "OK LAYEREDIT 19");
  const features = await device.editorCapabilities();
  assert.equal(features.macroSteps, 128);
  assert.equal(features.macroIntervalMax, 5000);
  const old = serial("OK FEATURES 12 8 16 1 2", "ERR UNKNOWN", "ERR UNKNOWN");
  assert.equal((await old.editorCapabilities()).macroIntervalMax, 0);
  const broken = serial("OK FEATURES 12 8 128 1 2", "ERR STORAGE");
  await assert.rejects(broken.editorCapabilities());
});

test("128-step reads retain interval; old firmware retains default timing", async () => {
  const device = serial(`OK MACRO2 128 500 ${Array(128).fill(4).join(" ")}`);
  device.macroIntervalMax = 5000;
  const macro = await device.macro(0, 128);
  assert.equal(macro.length, 128);
  assert.equal(macro.intervalMs, 500);
  assert.deepEqual(device.sent, ["MACRO2 0"]);
  const old = await serial("OK MACRO 1 4").macro(0, 16);
  assert.equal(old.intervalMs, 20);
  for (const line of ["OK MACRO2 1 5001 4", "OK MACRO2 2 500 4", "OK MACRO2 1 -1 4"]) {
    const invalid = serial(line);
    invalid.macroIntervalMax = 5000;
    await assert.rejects(invalid.macro(0, 128));
  }
  const invalid = serial("OK MACRO2 INVALID");
  invalid.macroIntervalMax = 5000;
  assert.equal(await invalid.macro(0, 128), null);
});

test("long decimal frames survive fragmented reads and oversized frames fail", async () => {
  const line = `OK MACRO2 128 5000 ${Array(128).fill(4294967295).join(" ")}`;
  assert.ok(line.length > 224 && line.length < 1456);
  const device = Object.create(SerialDevice.prototype);
  device.buffer = "";
  device.decoder = new TextDecoder();
  const chunks = [line.slice(0, 600), line.slice(600) + "\nOK NEXT\n"];
  device.reader = { read: async () => ({ value: new TextEncoder().encode(chunks.shift()), done: false }) };
  assert.equal(await device.readLine(), line);
  assert.equal(await device.readLine(), "OK NEXT");
  device.buffer = "x".repeat(1457);
  await assert.rejects(device.readLine());
});

async function snapshot(device) {
  return captureBackup(device, { caps: await device.capabilities(), keys: await device.layout(),
    features: await device.editorCapabilities(), encoders: await device.encoderLayout() });
}

test("backup round trip preserves all 128 steps and interval-only changes", async () => {
  const device = new DemoDevice();
  const before = await snapshot(device);
  const command = `MACROSET2 0 500 128 ${Array(128).fill(4).join(" ")}`;
  await device.save(command);
  const after = JSON.parse(JSON.stringify(await snapshot(device)));
  assert.equal(after.settings.macros[0].length, 128);
  assert.equal(after.settings.macroIntervals[0], 500);
  assert.equal(planRestore(before, after)[0].command, command);
  assert.deepEqual(planRestore(after, structuredClone(after)), []);
  const intervalOnly = structuredClone(after);
  intervalOnly.settings.macroIntervals[0] = 700;
  assert.match(planRestore(after, intervalOnly)[0].command, /^MACROSET2 0 700 128 /);
  for (const invalid of [-1, 5001, 1.5, null]) {
    intervalOnly.settings.macroIntervals[0] = invalid;
    assert.throws(() => planRestore(after, intervalOnly));
  }
});

test("legacy 16-step backups restore with original 20ms interval", async () => {
  const device = new DemoDevice();
  const current = await snapshot(device);
  const old = structuredClone(current);
  old.compatibility.macroLimits[1] = 16;
  delete old.settings.macroIntervals;
  delete old.macroIntervalMax;
  old.settings.macros[0] = [4, 5];
  assert.equal(planRestore(current, old)[0].command, "MACROSET2 0 20 2 4 5");
  const legacyCurrent = structuredClone(old);
  const desired = structuredClone(old);
  desired.settings.macros[0] = [6];
  assert.equal(planRestore(legacyCurrent, desired)[0].command, "MACROSET 0 1 6");
  desired.settings.macroIntervals = [500, 20];
  assert.throws(() => planRestore(legacyCurrent, desired));
});
