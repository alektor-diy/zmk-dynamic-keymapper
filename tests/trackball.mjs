import assert from "node:assert/strict";
import { test } from "node:test";
import { SerialDevice } from "../docs/serial.js";
import { DemoDevice } from "../docs/demo.js";
import { captureBackup, planRestore } from "../docs/backup.js";
import { setupTrackballs } from "../docs/trackball.js";
import { readFile } from "node:fs/promises";

function serial(...lines) {
  const device = Object.create(SerialDevice.prototype);
  device.encoder = new TextEncoder();
  device.sent = [];
  device.writer = { write: async bytes => device.sent.push(new TextDecoder().decode(bytes).trim()) };
  device.withTimeout = async operation => operation();
  device.readLine = async () => {
    assert.ok(lines.length, "unexpected extra protocol request");
    return lines.shift();
  };
  return device;
}

test("old firmware and unregistered keyboards have no trackball settings", async () => {
  assert.deepEqual(await serial("ERR UNKNOWN").trackballs(), []);
  assert.deepEqual(await serial("OK TRACKBALLS 0").trackballs(), []);
});

test("discovery preserves stable IDs, capabilities, saved values and RAM previews", async () => {
  const device = serial("OK TRACKBALLS 2",
    "OK TRACKBALL 7 1 1 1 1 1 0 3 2 1 1 5 Left ball",
    "OK TRACKBALL 42 2 1 1 1 2 16 1 1 1 2 16 Scroll ball");
  const items = await device.trackballs();
  assert.equal(items[0].id, 7);
  assert.equal(items[0].label, "Left ball");
  assert.deepEqual(items[0].current, [3, 2, 1, 1, 5]);
  assert.deepEqual(items[0].saved, [1, 1, 1, 1, 0]);
  assert.equal(items[1].mode, 2);
  assert.deepEqual(device.sent, ["TRACKBALLS", "TRACKBALL 0", "TRACKBALL 1"]);
});

test("invalid settings, unknown capabilities and duplicate IDs are rejected", async () => {
  for (const line of [
    "OK TRACKBALL 0 3 1 0 1 1 0 1 1 1 1 0 Ball",
    "OK TRACKBALL 0 1 1 1 2 1 0 1 1 1 1 0 Ball",
    "OK TRACKBALL 0 2 1 1 1 1 1 1 1 1 1 0 Ball",
    "OK TRACKBALL 0 4 1 1 1 1 0 1 1 1 1 0 Ball",
    "OK TRACKBALL 0 3 1 1 1 1 0 1 1 1 1 0",
  ]) await assert.rejects(serial("OK TRACKBALLS 1", line).trackballs());
  const duplicate = "OK TRACKBALL 1 3 1 1 1 1 0 1 1 1 1 0 Ball";
  await assert.rejects(serial("OK TRACKBALLS 2", duplicate, duplicate).trackballs());
});

test("preview, revert and save use authenticated writes and distinct acknowledgements", async () => {
  const device = serial("OK APPLIED", "OK APPLIED", "OK SAVED");
  device.supportsSessionUnlock = async () => true;
  device.unlockSession = async () => {};
  device.sessionToken = "abc";
  await device.previewTrackball(7, [2, 1, 1, 1, 0], () => {});
  await device.revertTrackball(7, () => {});
  await device.save("TRACKBALLSET 7 2 1 1 1 0", () => {});
  assert.deepEqual(device.sent, [
    "WRITE abc TRACKBALLPREVIEW 7 2 1 1 1 0", "WRITE abc TRACKBALLREVERT 7", "WRITE abc TRACKBALLSET 7 2 1 1 1 0",
  ]);
});

async function snapshot(device) {
  return captureBackup(device, { caps: await device.capabilities(), keys: await device.layout(),
    features: await device.editorCapabilities(), encoders: await device.encoderLayout() });
}

test("backup excludes unsaved previews and restores only changed persistent settings", async () => {
  const device = new DemoDevice();
  const before = await snapshot(device);
  await device.previewTrackball(0, [3, 2, 1, 2, 17]);
  const preview = await snapshot(device);
  assert.deepEqual(JSON.parse(JSON.stringify(preview)), JSON.parse(JSON.stringify(before)));
  assert.equal(planRestore(preview, before)[0].command, "TRACKBALLSET 0 1 1 1 1 0");
  await device.save("TRACKBALLSET 0 3 2 1 2 17");
  const after = await snapshot(device);
  assert.deepEqual(planRestore(after, before), [{ command: "TRACKBALLSET 0 1 1 1 1 0",
    check: "TRACKBALLCHECK 0 1 1 1 1 0", label: "トラックボール 0" }]);
  await device.previewTrackball(0, [8, 1, 1, 1, 0]);
  await device.revertTrackball(0);
  assert.deepEqual((await device.trackballs())[0].current, [3, 2, 1, 2, 17]);
  const invalid = structuredClone(before);
  invalid.settings.trackballs[0].values[1] = 0;
  assert.throws(() => planRestore(after, invalid));
  const missing = structuredClone(before);
  delete missing.settings.trackballs;
  assert.throws(() => planRestore(after, missing));
  const differentPath = structuredClone(before);
  differentPath.compatibility.trackballs[0][2] = "/a/different/listener";
  assert.throws(() => planRestore(after, differentPath));
});

test("backups remain compatible on keyboards without registered processors", async () => {
  const device = new DemoDevice();
  device.trackballItems = [];
  const backup = await snapshot(device);
  assert.equal(backup.compatibility.trackballs, undefined);
  assert.equal(backup.settings.trackballs, undefined);
  assert.deepEqual(planRestore(backup, structuredClone(backup)), []);
});

// A small DOM fixture exercises the controller without requiring a browser or USB hardware.
class Element {
  constructor(tag = "div") {
    this.tag = tag;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.hidden = false;
    this.disabled = false;
    this.value = "";
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(type, handler) { this.listeners.set(type, handler); }
  fire(type) { this.listeners.get(type)?.(); }
  add(option) { this.append(option); if (option.selected) this.value = option.value; }
  querySelectorAll(selector) {
    const tags = selector.split(",").map(tag => tag.trim());
    return this.children.flatMap(child => child instanceof Element ?
      [...(tags.includes(child.tag) ? [child] : []), ...child.querySelectorAll(selector)] : []);
  }
}

test("menu order, capability filtering, live preview, save, cancel and empty state", async () => {
  const html = await readFile(new URL("../docs/index.html", import.meta.url), "utf8");
  const nav = html.slice(html.indexOf('<nav class="editor-nav"'), html.indexOf("</nav>"));
  assert.deepEqual([...nav.matchAll(/id="show-([a-z-]+)"/g)].map(match => match[1]),
    ["keymap", "combos", "macros", "trackball", "key-test"]);
  const oldDocument = globalThis.document;
  const oldOption = globalThis.Option;
  globalThis.document = { createElement: tag => new Element(tag), createTextNode: text => text };
  globalThis.Option = class {
    constructor(text, value, defaultSelected, selected) { Object.assign(this, { text, value, selected }); }
  };
  try {
    const ids = ["trackball-list", "trackball-result", "trackball-empty", "trackball-nav-dirty",
      "trackball-draft-state", "show-trackball", "trackball-actions", "trackball-refresh", "trackball-save", "trackball-cancel"];
    const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
    const device = new DemoDevice();
    const state = { device, busy: false, info: { status: "active" } };
    let pending;
    const controller = setupTrackballs({ elements, state: () => state, notice() {},
      run(operation, reportError) {
        pending = (async () => {
          state.busy = true;
          controller.refresh();
          try { await operation(device); } catch (error) { reportError(error); }
          finally { state.busy = false; controller.refresh(); }
        })();
        return pending;
      },
    });
    controller.setConnection([]);
    assert.equal(elements["trackball-list"].hidden, true);
    assert.equal(elements["trackball-actions"].hidden, true);
    assert.equal(elements["trackball-empty"].hidden, false);
    device.trackballItems[0].mode = 1;
    controller.setConnection(await device.trackballs());
    assert.equal(elements["trackball-list"].querySelectorAll("select").length, 1);
    assert.equal(elements["trackball-list"].querySelectorAll("input").length, 3);
    const ratio = elements["trackball-list"].querySelectorAll("select")[0];
    ratio.value = "3/2";
    ratio.fire("change");
    assert.equal(ratio.disabled, true);
    await pending;
    assert.deepEqual((await device.trackballs())[0].current, [3, 2, 1, 1, 0]);
    assert.equal(controller.hasDraft(), true);
    assert.equal(elements["trackball-save"].disabled, false);
    elements["trackball-cancel"].fire("click");
    await pending;
    assert.equal(controller.hasDraft(), false);
    assert.deepEqual((await device.trackballs())[0].current, [1, 1, 1, 1, 0]);
    const checkbox = elements["trackball-list"].querySelectorAll("input")[0];
    checkbox.checked = true;
    checkbox.fire("change");
    await pending;
    elements["trackball-save"].fire("click");
    await pending;
    assert.equal(controller.hasDraft(), false);
    assert.deepEqual((await device.trackballs())[0].saved, [1, 1, 1, 1, 1]);
    device.trackballItems = [{ id: 7, mode: 2, label: "Scroll", saved: [1, 1, 1, 1, 0], current: [1, 1, 1, 1, 0] }];
    controller.setConnection(await device.trackballs());
    assert.equal(elements["trackball-list"].querySelectorAll("select").length, 1);
    assert.equal(elements["trackball-list"].querySelectorAll("input").length, 2);
    controller.setConnection([]);
    assert.equal(elements["trackball-list"].children.length, 0);
    assert.equal(elements["trackball-actions"].hidden, true);
  } finally {
    globalThis.document = oldDocument;
    globalThis.Option = oldOption;
  }
});
