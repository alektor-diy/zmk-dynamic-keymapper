import { delay, isUsage, lastUnlockMessage, supportsUsage } from "./serial.js?v=usb-recovery-1";
import { decodeMacroStep, encodeMacroStep, validMacroSteps } from "./keycodes.js?v=bt-actions";
import { isBluetoothAction } from "./bluetooth.js";
import { validTrackballSettings } from "./trackball.js?v=trackball-tenths-3";

const format = "zmk-dynamic-keymapper";
const version = 1;
const uint32 = 0xffffffff;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const sortedEntries = map => [...map].sort(([first], [second]) => first - second);
const encoder = new TextEncoder();
const maxJsonDepth = 32;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

// A format-v1 backup uses a shallow object/array tree. Bound traversal before
// later compatibility comparisons stringify nested imported values.
function validateJsonDepth(value) {
  const pending = [[value, 0]];
  while (pending.length) {
    const [node, depth] = pending.pop();
    if (node === null || typeof node !== "object") continue;
    if (depth > maxJsonDepth) throw new Error("設定ファイルの構造が深すぎます。");
    for (const child of Object.values(node)) {
      if (child !== null && typeof child === "object") pending.push([child, depth + 1]);
    }
  }
}

export async function readBackupFile(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error("設定ファイルが大きすぎます。");
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error("設定ファイルを JSON として読み込めませんでした。");
  }
  if (!record(data) || data.format !== format || data.version !== version ||
      !record(data.compatibility) || !record(data.settings) ||
      !Array.isArray(data.settings.keymap) || !Array.isArray(data.settings.macros) ||
      !Array.isArray(data.settings.combos)) {
    throw new Error("この設定ファイルの形式には対応していません。");
  }
  validateJsonDepth(data);
  return data;
}

export async function settledInfo(device) {
  const deadline = Date.now() + 5000;
  let info = await device.info();
  while (info.status === "pending" && Date.now() < deadline) {
    await delay(100);
    info = await device.info();
  }
  if (info.status !== "active") {
    throw new Error(info.status === "invalid" ? "コンボ設定を読み込めません。コンボ画面で状態を確認してください。" :
      "設定が適用待ちです。キーを離してからやり直してください。");
  }
  return info;
}

export async function captureBackup(device, context, progress) {
  const { caps, keys, features, encoders } = context;
  const info = await settledInfo(device);
  const firmware = await device.backupIdentity();
  const layers = await device.keymapLayers(caps.layerCount, features.layerNameBytes);
  const behaviors = await device.keymapBehaviors(features.behaviorCount);
  const combos = await device.combos(info, caps);
  const trackballItems = await device.trackballs();
  const macros = [];
  const macroIntervals = [];
  for (let slot = 0; slot < features.macroSlots; ++slot) {
    const macro = await device.macro(slot, features.macroSteps);
    if (macro === null) throw new Error(`マクロ ${slot} を読み込めませんでした。`);
    macros.push(macro.map(encodeMacroStep));
    macroIntervals.push(macro.intervalMs ?? 20);
  }
  const keymap = [];
  for (const [index, layer] of layers.entries()) {
    progress?.(index + 1, layers.length);
    const bindings = [];
    for (const { position } of keys) {
      const { id, parameters } = await device.binding(layer.id, position);
      bindings.push([id, ...parameters]);
    }
    const rotations = [];
    for (const { encoder: sensor } of encoders) {
      const binding = await device.encoderBinding(layer.id, sensor);
      rotations.push(binding?.parameters ?? null);
    }
    keymap.push({ id: layer.id, name: layer.savedName, bindings, encoders: rotations });
  }
  const compatibility = {
    firmware,
    keys: keys.map(({ position, x, y, width, height, rotation, rx, ry }) =>
      [position, x, y, width, height, rotation, rx, ry]),
    layers: layers.map(({ id }) => id),
    encoders: encoders.map(({ encoder: sensor }) => sensor),
    comboLimits: [info.slots, caps.maxKeys, caps.layerCount],
    macroLimits: [features.macroSlots, features.macroSteps, features.macro],
    layerNameBytes: features.layerNameBytes,
    actions: sortedEntries(caps.actions),
    behaviors: sortedEntries(behaviors).map(([id, behavior]) => [
      id, behavior.name, ...behavior.parameters, behavior.editable,
      (behavior.operations ?? []).map(({ value, profileCount, name }) => [value, profileCount, name]),
    ]),
  };
  if (trackballItems.length) compatibility.trackballs = trackballItems.map(({ id, mode, label }) => [id, mode, label]);
  const trackballs = trackballItems.map(({ id, saved }) => ({ id, values: [...saved] }));
  const backup = { format, version, compatibility, extendedKeys: Boolean(caps.extendedKeys),
    keyRanges: caps.keyRanges ?? null, bluetoothActions: [...(caps.bluetooth?.keys() ?? [])],
    settings: { keymap, combos, macros, ...(trackballs.length ? { trackballs } : {}) } };
  if (features.macroIntervalMax) {
    backup.macroIntervalMax = features.macroIntervalMax;
    backup.settings.macroIntervals = macroIntervals;
  }
  // Use live values when planning a restore, but export only persisted settings to JSON.
  Object.defineProperty(backup, "liveTrackballs", { value: trackballItems });
  return backup;
}

function validateMacro(steps, limit) {
  return Array.isArray(steps) && steps.length <= limit && steps.every(step => integer(step, 0, uint32)) &&
    validMacroSteps(steps.map(decodeMacroStep));
}

const sameChord = (first, second) =>
  Boolean(first && second && first.layers === second.layers && same(first.positions, second.positions));

function planCombos(before, after, compatibility, keyCaps) {
  const [slots, maxKeys, layerCount] = compatibility.comboLimits;
  if (!Array.isArray(after) || after.length > slots) throw new Error("コンボの件数が無効です。");
  const outputs = new Set(compatibility.actions.map(([id]) => id));
  const current = new Map(before.map(combo => [combo.slot, combo]));
  const desired = new Map();
  for (const combo of after) {
    const { slot, output, timeout, idle, layers, slow, positions } = combo ?? {};
    if (!integer(slot, 0, slots - 1) || desired.has(slot) ||
        !(isUsage(output) || outputs.has(output) || isBluetoothAction(output)) ||
        !integer(timeout, 1, 65535) || !integer(idle, 0, 65535) ||
        !integer(layers, 0, 2 ** layerCount - 1) || !integer(slow, 0, 1) ||
        !Array.isArray(positions) || positions.length < 2 || positions.length > maxKeys ||
        positions.some((key, i) => !integer(key, 0, compatibility.keys.length - 1) ||
          (i > 0 && key <= positions[i - 1]))) {
      throw new Error("コンボ設定に無効な値があります。");
    }
    desired.set(slot, { slot, output, timeout, idle, layers, slow, positions });
  }
  const remove = [];
  const put = [];
  for (const [slot, old] of current) {
    if (!sameChord(old, desired.get(slot))) {
      remove.push({ command: `DEL ${slot}`, label: `コンボ ${slot}`, combo: true });
    }
  }
  for (const [slot, combo] of desired) {
    const old = current.get(slot);
    if (same(old, combo)) continue;
    if (!outputs.has(combo.output) && !keyCaps.bluetoothActions?.includes(combo.output) &&
        !supportsUsage(combo.output, keyCaps)) {
      throw new Error(`コンボ ${slot} の出力は、このファームウェアでは使えません。`);
    }
    if (!sameChord(old, combo) && [...desired].some(([otherSlot, other]) =>
      otherSlot !== slot && same(combo.positions, other.positions) &&
      (!combo.layers || !other.layers || (combo.layers & other.layers)))) {
      throw new Error(`コンボ ${slot} の組み合わせとレイヤーが重複しています。`);
    }
    const { output, timeout, idle, layers, slow, positions } = combo;
    put.push({ command: `PUT ${slot} ${output} ${timeout} ${idle} ${layers} ${slow} ${positions.join(" ")}`,
      label: `コンボ ${slot}`, combo: true });
  }
  return [...remove, ...put];
}

export function planRestore(current, desired) {
  const compatibility = current.compatibility;
  if (!desired.compatibility || !Object.entries(compatibility).every(([key, value]) =>
    key === "macroLimits" ? Array.isArray(desired.compatibility[key]) &&
      desired.compatibility[key].length === 3 && desired.compatibility[key][0] === value[0] &&
      integer(desired.compatibility[key][1], 1, value[1]) && desired.compatibility[key][2] === value[2] :
      same(desired.compatibility[key], value))) {
    throw new Error("設定ファイルとキーボードの配列またはファームウェア構成が一致しません。");
  }
  const { keymap, macros, combos } = desired.settings ?? {};
  const intervals = desired.settings?.macroIntervals ?? (Array.isArray(macros) ? macros.map(() => 20) : null);
  if (!Array.isArray(keymap) || keymap.length !== current.settings.keymap.length ||
      !Array.isArray(macros) || macros.length !== current.settings.macros.length ||
      !Array.isArray(intervals) || intervals.length !== macros.length ||
      intervals.some(value => !integer(value, 0, current.macroIntervalMax ?? 5000) ||
        (!current.macroIntervalMax && value !== 20))) {
    throw new Error("設定ファイルのレイヤー数またはマクロ数が一致しません。");
  }
  const behaviorIds = new Map(compatibility.behaviors.map(([id, name]) => [id, name]));
  const isUnlock = id => behaviorIds.get(id)?.toLowerCase().replace(/[ _-]/g, "") === "zdkmunlock";
  const firmwareChecks = compatibility.firmware !== null;
  const changes = [];
  const removeUnlocks = [];
  const clearMacros = [];
  const trackballItems = desired.settings?.trackballs ?? [];
  const currentTrackballs = current.settings.trackballs ?? [];
  if (!Array.isArray(trackballItems) || trackballItems.length !== currentTrackballs.length) {
    throw new Error("トラックボールの構成が一致しません。");
  }
  for (const [index, old] of currentTrackballs.entries()) {
    const item = trackballItems[index];
    const mode = compatibility.trackballs[index][1];
    if (item?.id !== old.id || !validTrackballSettings(item.values, mode)) {
      throw new Error("トラックボールの設定に無効な値があります。");
    }
    const live = current.liveTrackballs?.find(entry => entry.id === old.id)?.current ?? old.values;
    if (!same(item.values, old.values) || !same(item.values, live)) {
      const args = `${item.id} ${item.values.join(" ")}`;
      changes.push({ command: `TRACKBALLSET ${args}`, check: `TRACKBALLCHECK ${args}`,
        label: `トラックボール ${item.id}` });
    }
  }
  for (const [slot, steps] of macros.entries()) {
    if (!validateMacro(steps, compatibility.macroLimits[1])) throw new Error(`マクロ ${slot} が無効です。`);
    const interval = intervals[slot];
    if (same(steps, current.settings.macros[slot]) &&
        (!steps.length || interval === (current.settings.macroIntervals?.[slot] ?? 20))) continue;
    if (steps.map(decodeMacroStep).some(({ op, value }) =>
      op !== 3 && !current.bluetoothActions?.includes(value) && !supportsUsage(value, current))) {
      throw new Error(`マクロ ${slot} に、このファームウェアで使えないキーまたは動作があります。`);
    }
    (steps.length ? changes : clearMacros).push({
      command: [...(current.macroIntervalMax ? ["MACROSET2", slot, interval] : ["MACROSET", slot]),
        steps.length, ...steps].join(" "), label: `マクロ ${slot}`,
    });
  }
  for (const [index, old] of current.settings.keymap.entries()) {
    const layer = keymap[index];
    if (layer?.id !== old.id || typeof layer.name !== "string" ||
        !Array.isArray(layer.bindings) || layer.bindings.length !== old.bindings.length ||
        !Array.isArray(layer.encoders) || layer.encoders.length !== old.encoders.length) {
      throw new Error("レイヤーの構成が一致しません。");
    }
    if (layer.name !== old.name) {
      const bytes = encoder.encode(layer.name);
      if (!compatibility.layerNameBytes || bytes.length > compatibility.layerNameBytes ||
          /[\u0000-\u001f\u007f]/.test(layer.name) || layer.name.trim() !== layer.name ||
          new TextDecoder().decode(bytes) !== layer.name || (!bytes.length && !firmwareChecks)) {
        throw new Error(`レイヤー ${layer.id} の名前を復元できません。`);
      }
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("") || "-";
      changes.push({ command: `LAYERSET ${layer.id} ${hex}`, check: `LAYERCHECK ${layer.id} ${hex}`,
        label: `レイヤー ${layer.id} の名前` });
    }
    for (const [position, binding] of layer.bindings.entries()) {
      if (same(binding, old.bindings[position])) continue;
      const label = `レイヤー ${layer.id} のキー ${position}`;
      if (!Array.isArray(binding) || binding.length !== 3 ||
          !binding.every(value => integer(value, 0, uint32)) ||
          !(behaviorIds.has(binding[0]) || (firmwareChecks && same(binding, [65535, 0, 0])))) {
        throw new Error(`${label}の割り当てを復元できません。`);
      }
      const args = [layer.id, position, ...binding].join(" ");
      const removesUnlock = isUnlock(old.bindings[position][0]) && !isUnlock(binding[0]);
      const change = { command: `BINDSET ${args}`, check: `BINDCHECK ${args}`, label };
      (removesUnlock ? removeUnlocks : changes).push(change);
    }
    for (const [sensor, codes] of layer.encoders.entries()) {
      if (same(codes, old.encoders[sensor])) continue;
      const label = `レイヤー ${layer.id} のエンコーダー ${sensor + 1}`;
      if (!old.encoders[sensor] || !Array.isArray(codes) || codes.length !== 2 ||
          !codes.every(value => integer(value, 1, uint32))) {
        throw new Error(`${label}の割り当てを復元できません。`);
      }
      const args = [layer.id, compatibility.encoders[sensor], ...codes].join(" ");
      changes.push({ command: `ENCODERSET ${args}`, check: `ENCODERCHECK ${args}`, label });
    }
  }
  if (removeUnlocks.length) {
    if (!keymap.some(layer => layer.bindings.some(([id]) => isUnlock(id)))) {
      throw new Error(lastUnlockMessage);
    }
    if (!firmwareChecks) throw new Error("ZDKM 解除キーの変更を復元するには、ファームウェアを更新してください。");
  }
  const comboChanges = planCombos(current.settings.combos, combos, compatibility, current);
  return [...changes, ...removeUnlocks, ...comboChanges, ...clearMacros];
}
