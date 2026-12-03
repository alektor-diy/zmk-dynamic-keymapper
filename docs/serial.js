import { decodeMacroStep, unpackUsage } from "./keycodes.js?v=bt-actions";
import { bluetoothActions, isBluetoothAction } from "./bluetooth.js";
import { validTrackballSettings } from "./trackball.js?v=trackball-tenths-3";

export const lastUnlockMessage =
  "最後の &zdkm_unlock キーは保護されています。変更するには、先に別のキーに &zdkm_unlock を割り当ててください。";

export class ConnectionError extends Error {}
class ProtocolError extends Error {
  constructor(code) {
    super(RESPONSE_ERRORS[code] ?? "キーボードが要求を拒否しました。");
    this.code = code;
  }
}

const RESPONSE_ERRORS = {
  FRAME: "機器が通信データを読み取れませんでした。",
  LOCKED: "書き込み許可が切れました。もう一度保存してください。",
  INVALID: "キー位置または出力キーを確認してください。",
  KEY_USAGE: "このファームウェアの HID 設定では、このキーを使えません。",
  DUPLICATE: "同じ組み合わせのコンボがすでにあります。",
  BUSY: "キーボードが設定を処理中です。すべてのキーを離して再読み込みしてください。",
  RESET_REQUIRED: "保存済みの設定を読み込めません。コンボ設定の初期化が必要です。",
  NO_SPACE: "キーボードの保存領域に空きがありません。",
  STORAGE: "キーボードへの書き込みに失敗しました。",
  UPGRADE: "このコンボを編集するには新しいバージョンの設定ツールを使ってください。",
  EDIT_BUSY: "設定を書き込めません。Studio の未保存変更を保存または破棄し、Studio を切断してから再試行してください。",
  KEYS_HELD: "すべてのキーを離してから、もう一度保存してください。",
  PROTECTED: "このキーには ZDKM の解除動作が割り当てられています。",
  LAST_UNLOCK: lastUnlockMessage,
  RESTART: "保存状態を再読み込みできませんでした。キーボードを再起動して確認してください。",
};

const INFO_STATES = new Set(["active", "pending", "invalid", "loading"]);
const LEGACY_UNLOCK_TIMEOUT = 20000;
const POSITION_BITMAP_BYTES = 32;
export const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function requestLabel(command) {
  const words = command.trim().split(/ +/);
  if (words[0] === "WRITE") words.splice(0, 2);
  const operation = words[0];
  // Include only read-only numeric addresses. Never display session tokens or
  // macro/keymap contents when reporting a failed USB request.
  return /^(INFO|CAPS|ACTION|FEATURES|MACROCONFIG|LAYEREDIT|LAYER|UNLOCKKEYS|BEHAVIOR|BEHAVIOROPS|BIND|KEY|MACRO|MACRO2)$/.test(operation) &&
    words.slice(1).every(word => /^\d+$/.test(word)) ? words.join(" ") : operation;
}

function integer(value, minimum, maximum) {
  const n = Number(value);
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(n) || n < minimum || n > maximum) {
    throw new ConnectionError("キーボードから想定外の値が返されました。");
  }
  return n;
}

function appendPositions(bitmap, start, count, positions) {
  if (!/^[\da-f]+$/i.test(bitmap) || bitmap.length !== 2 * Math.ceil(count / 8)) {
    throw new ConnectionError("無効なキー位置を受信しました。");
  }
  for (let offset = 0; offset < count; offset += 8) {
    const byte = parseInt(bitmap.slice(offset / 4, offset / 4 + 2), 16);
    for (let bit = 0; bit < Math.min(8, count - offset); ++bit) {
      if (byte & (1 << bit)) positions.add(start + offset + bit);
    }
  }
}

export function isUsage(usage) {
  return Boolean(unpackUsage(usage));
}

export function isExtendedUsage(usage) {
  return (usage >= 0x68 && usage <= 0x73) || (usage >= 0x87 && usage <= 0x8b);
}

export function supportsUsage(value, caps) {
  const key = unpackUsage(value);
  if (!key) return false;
  if (!caps?.keyRanges) {
    return (value >= 4 && value <= 0x65) || (value >= 0xe0 && value <= 0xe7) ||
      Boolean(caps?.extendedKeys && isExtendedUsage(value));
  }
  const usage = key & 0xffff;
  if ((key & 0xff0000) === 0x0c0000) return usage <= caps.keyRanges[1];
  return usage <= caps.keyRanges[0] || (usage >= 0xe0 && usage <= 0xe7);
}

export class SerialDevice {
  static async open(port) {
    try {
      await port.open({ baudRate: 115200 });
    } catch (error) {
      throw new ConnectionError("選択したポートを開けませんでした。他のブラウザー、Studio、CLI でこのポートを使っている場合は切断してください。", { cause: error });
    }
    let device;
    try {
      await port.setSignals({ dataTerminalReady: true });
      device = new SerialDevice(port);
      await device.withTimeout(async () => {
        await device.writer.write(device.encoder.encode("\nHELLO\n"));
        for (let attempt = 0; attempt < 3; attempt++) {
          if (await device.readLine() === "OK ZDKM 1") return;
        }
        throw new ConnectionError("ZDKM プロトコル v1 の応答がありません。");
      });
      return device;
    } catch (error) {
      if (device) await device.close();
      else if (port.readable || port.writable) await port.close().catch(() => {});
      throw new ConnectionError("接続できませんでした。ZDKM 専用の USB ポートを選んでください。", { cause: error });
    }
  }

  constructor(port) {
    this.port = port;
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
    this.buffer = "";
    this.closing = null;
    this.sessionToken = undefined;
    this.sessionWaitUnlimited = false;
  }

  async withTimeout(operation) {
    if (this.closing) throw new ConnectionError("USB 接続が終了しました。");
    let timer;
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ConnectionError("キーボードからの応答がありません。")), 2500);
      });
      return await Promise.race([operation(), deadline]);
    } catch (error) {
      if (error instanceof ConnectionError) throw error;
      throw new ConnectionError("USB 通信が切断されました。", { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }

  async readLine() {
    for (;;) {
      const end = this.buffer.indexOf("\n");
      if (end >= 0 && end <= 1456) {
        const line = this.buffer.slice(0, end).trim();
        this.buffer = this.buffer.slice(end + 1);
        return line;
      }
      if (this.buffer.length > 1456) throw new ConnectionError("USB から長すぎる応答を受信しました。");
      const { value, done } = await this.reader.read();
      if (done) throw new ConnectionError("USB 接続が終了しました。");
      this.buffer += this.decoder.decode(value, { stream: true });
    }
  }

  async request(command, expected, count = 0) {
    let line;
    try {
      line = await this.withTimeout(async () => {
        await this.writer.write(this.encoder.encode(command + "\n"));
        return this.readLine();
      });
    } catch (error) {
      if (!(error instanceof ConnectionError)) throw error;
      throw new ConnectionError(`${error.message}（確認項目: ${requestLabel(command)}）`, { cause: error });
    }
    const [kind, response, ...values] = line.split(/ +/);
    if (kind === "ERR") throw new ProtocolError(response);
    if (kind !== "OK" || !expected.includes(response) || (count !== null && values.length !== count)) {
      throw new ConnectionError(`キーボードから想定外の応答が返されました。（確認項目: ${requestLabel(command)}）`);
    }
    return { response, values, line };
  }

  async capabilities() {
    let values;
    try {
      ({ values } = await this.request("CAPS", ["CAPS"], 3));
    } catch (error) {
      if (error instanceof ProtocolError && error.code === "UNKNOWN") {
        return { legacy: true, maxKeys: 2, layerCount: 0, actions: new Map() };
      }
      throw error;
    }
    const [maxKeys, layerCount, count] = [
      integer(values[0], 2, 20), integer(values[1], 1, 32), integer(values[2], 0, 327),
    ];
    const actions = new Map();
    for (let i = 0; i < count; i++) {
      const { values: [code, ...label] } = await this.request(`ACTION ${i}`, ["ACTION"], null);
      const id = integer(code, 257, 583);
      if (!label.length || actions.has(id)) throw new ConnectionError("無効な Behavior 一覧を受信しました。");
      actions.set(id, label.join(" "));
    }
    let extendedKeys = false;
    try {
      const { values: [supported] } = await this.request("EXTKEYS", ["EXTKEYS"], 1);
      extendedKeys = Boolean(integer(supported, 0, 1));
    } catch (error) {
      if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
    }
    let keyRanges = null;
    try {
      const { values: [keyboard, consumer] } = await this.request("KEYRANGES", ["KEYRANGES"], 2);
      keyRanges = [integer(keyboard, 0x65, 0xff), integer(consumer, 1, 0xfff)];
    } catch (error) {
      if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
    }
    let bluetooth = new Map();
    try {
      const { values: [profiles, outputs] } = await this.request("BTACTIONS", ["BTACTIONS"], 2);
      bluetooth = bluetoothActions(integer(profiles, 0, 256), integer(outputs, 0, 15));
    } catch (error) {
      if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
    }
    return { legacy: false, maxKeys, layerCount, actions, extendedKeys, keyRanges, bluetooth };
  }

  async editorCapabilities() {
    try {
      const { values } = await this.request("FEATURES", ["FEATURES"], 5);
      const [behaviorCount, macroSlots, macroSteps, keyPress, macro] = values.map((value, i) =>
        integer(value, i < 3 ? 1 : 0, [65535, 8, 128, 65534, 65534][i]));
      let macroIntervalMax = 0;
      try {
        const config = await this.request("MACROCONFIG", ["MACROCONFIG"], 1);
        macroIntervalMax = integer(config.values[0], 1, 5000);
      } catch (error) {
        if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
      }
      this.macroIntervalMax = macroIntervalMax;
      let layerNameBytes = 0;
      try {
        const info = await this.request("LAYEREDIT", ["LAYEREDIT"], 1);
        layerNameBytes = integer(info.values[0], 0, 73);
      } catch (error) {
        if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
      }
      return { behaviorCount, macroSlots, macroSteps, keyPress, macro, layerNameBytes, macroIntervalMax };
    } catch (error) {
      if (error instanceof ProtocolError && error.code === "UNKNOWN") return null;
      throw error;
    }
  }

  async backupIdentity() {
    try {
      const { values } = await this.request("BACKUPID", ["BACKUPID"], 2);
      return values.map(value => integer(value, 0, 0xffffffff));
    } catch (error) {
      if (error instanceof ProtocolError && error.code === "UNKNOWN") return null;
      throw error;
    }
  }

  async checkRestoreCommand(command) {
    await this.request(command, ["VALID"]);
  }

  async keymapLayers(count, layerNameBytes) {
    const layers = [];
    for (let index = 0; index < count; index++) {
      const { values: [id], line } = await this.request(`LAYER ${index}`, ["LAYER"], null);
      const layer = integer(id, 0, 255);
      if (layer === 255) continue;
      if (layer >= count || layers.some(item => item.id === layer)) {
        throw new ConnectionError("無効なレイヤー一覧を受信しました。");
      }
      const label = line.slice(`OK LAYER ${id} `.length);
      const savedName = !layerNameBytes && label === "-" ? "" : label;
      layers.push({ id: layer, name: savedName || `レイヤー ${layer}`, savedName });
    }
    return layers;
  }

  async keymapBehaviors(count, { includeOperations = true, isCurrent = () => true } = {}) {
    const behaviors = new Map();
    let supportsOperations = includeOperations;
    for (let index = 0; index < count && isCurrent(); index++) {
      const { values: [id, first, second, supported, ...label] } =
        await this.request(`BEHAVIOR ${index}`, ["BEHAVIOR"], null);
      const code = integer(id, 0, 65535);
      if (code === 65535) continue;
      const behavior = {
        name: label.join(" "), parameters: [integer(first, 0, 3), integer(second, 0, 3)],
        editable: !!integer(supported, 0, 1),
      };
      if (supportsOperations && behavior.editable && behavior.parameters[0] === 1) {
        try {
          const operations = await this.behaviorOperations(index);
          if (operations.length) behavior.operations = operations;
        } catch (error) {
          if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
          supportsOperations = false;
        }
      }
      behaviors.set(code, behavior);
    }
    return behaviors;
  }

  async behaviorOperations(index) {
    const operations = [];
    for (let entry = 0; entry <= 32; ++entry) {
      const { values: [value, count, ...label] } =
        await this.request(`BEHAVIOROPS ${index} ${entry}`, ["BEHAVIOROPS"], null);
      if (value === "END" && count === undefined) return operations;
      const code = integer(value, 0, 0xffffffff);
      if (!label.length || operations.some(operation => operation.value === code) || entry === 32) break;
      operations.push({ value: code, profileCount: integer(count, 0, 256), name: label.join(" ") });
    }
    throw new ConnectionError("無効な動作の選択肢を受信しました。");
  }

  async binding(layer, position) {
    const { values: [id, ...parameters] } = await this.request(`BIND ${layer} ${position}`, ["BIND"], 3);
    return { id: integer(id, 0, 65535), parameters: parameters.map(value => integer(value, 0, 0xffffffff)) };
  }

  async unlockLayers(layers, keyCount, features, isCurrent, readBinding = (layer, position) => this.binding(layer, position)) {
    const count = Math.min(keyCount, 256);
    const matches = [];
    try {
      for (const layer of layers) {
        if (!isCurrent()) return [];
        const { values: [bitmap] } = await this.request(`UNLOCKKEYS ${layer.id}`, ["UNLOCKKEYS"], 1);
        const positions = new Set();
        appendPositions(bitmap, 0, count, positions);
        if (positions.size) matches.push({ ...layer, positions });
      }
      return matches;
    } catch (error) {
      if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
    }

    if (!features) return [];
    let unlockId;
    for (let index = 0; index < features.behaviorCount && isCurrent(); ++index) {
      const { values: [id, , , , ...name] } = await this.request(`BEHAVIOR ${index}`, ["BEHAVIOR"], null);
      if (name.join("").toLowerCase().replace(/[_-]/g, "") === "zdkmunlock") {
        unlockId = integer(id, 0, 65534);
        break;
      }
    }
    if (unlockId === undefined) return [];
    for (const layer of layers) {
      const positions = new Set();
      for (let position = 0; position < count; ++position) {
        if (!isCurrent()) return [];
        if ((await readBinding(layer.id, position)).id === unlockId) positions.add(position);
      }
      if (positions.size) matches.push({ ...layer, positions });
    }
    return matches;
  }

  async startKeyTest() {
    try {
      if (!this.sessionToken) throw new ProtocolError("UNKNOWN");
      await this.request(`WRITE ${this.sessionToken} KEYTESTSTART`, ["KEYTESTSTART"]);
    } catch (error) {
      if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
      throw new Error("キーテストを使うには、ZDKM を含むファームウェアを更新してください。", { cause: error });
    }
  }

  async keyTestState(count, isCurrent) {
    const down = new Set();
    const seen = new Set();
    try {
      for (let offset = 0; offset < Math.ceil(count / 8) && isCurrent(); offset += POSITION_BITMAP_BYTES) {
        const { values } = await this.request(`WRITE ${this.sessionToken} KEYTEST ${offset}`, ["KEYTEST"], 2);
        const start = offset * 8;
        const length = Math.min(POSITION_BITMAP_BYTES * 8, count - start);
        appendPositions(values[0], start, length, down);
        appendPositions(values[1], start, length, seen);
      }
    } catch (error) {
      if (error instanceof ProtocolError && error.code === "TEST_INACTIVE") return null;
      throw error;
    }
    return { down, seen };
  }

  async stopKeyTest() {
    await this.request(`WRITE ${this.sessionToken} KEYTESTSTOP`, ["KEYTESTSTOP"]);
  }

  async trackballs() {
    let count;
    try {
      const { values } = await this.request("TRACKBALLS", ["TRACKBALLS"], 1);
      count = integer(values[0], 0, 256);
    } catch (error) {
      if (error instanceof ProtocolError && error.code === "UNKNOWN") return [];
      throw error;
    }
    const items = [];
    for (let index = 0; index < count; ++index) {
      const { values } = await this.request(`TRACKBALL ${index}`, ["TRACKBALL"], null);
      const id = integer(values[0], 0, 255);
      const mode = integer(values[1], 1, 3);
      const saved = values.slice(2, 7).map(value => integer(value, 0, 31));
      const current = values.slice(7, 12).map(value => integer(value, 0, 31));
      const label = values.slice(12).join(" ");
      if (!label || items.some(item => item.id === id) ||
          !validTrackballSettings(saved, mode) || !validTrackballSettings(current, mode)) {
        throw new ConnectionError("Invalid trackball settings response.");
      }
      items.push({ id, mode, label, saved, current });
    }
    return items;
  }

  async previewTrackball(id, values, notify) {
    await this.write(`TRACKBALLPREVIEW ${id} ${values.join(" ")}`, notify, "APPLIED");
  }

  async revertTrackball(id, notify) {
    await this.write(`TRACKBALLREVERT ${id}`, notify, "APPLIED");
  }

  async encoderLayout() {
    try {
      const { values: [value] } = await this.request("ENCODERS", ["ENCODERS"], 1);
      return Array.from({ length: integer(value, 0, 255) }, (_, encoder) => ({ encoder }));
    } catch (error) {
      if (error instanceof ProtocolError && error.code === "UNKNOWN") return [];
      throw error;
    }
  }

  async encoderBinding(layer, index) {
    const { values } = await this.request(`ENCODER ${layer} ${index}`, ["ENCODER"], 2);
    const codes = values.map(value => integer(value, 0, 0xffffffff));
    if (!codes[0] && !codes[1]) return null;
    if (codes.includes(0)) throw new ConnectionError("無効なエンコーダー設定を受信しました。");
    return { parameters: codes };
  }

  async macro(slot, limit) {
    const operation = this.macroIntervalMax ? "MACRO2" : "MACRO";
    const { values: [count, ...items] } = await this.request(`${operation} ${slot}`, [operation], null);
    if (count === "INVALID" && items.length === 0) return null;
    const intervalMs = this.macroIntervalMax ? integer(items.shift(), 0, this.macroIntervalMax) : 20;
    if (integer(count, 0, limit) !== items.length) throw new ConnectionError("無効なマクロを受信しました。");
    const steps = items.map(item => {
      const { op, value } = decodeMacroStep(integer(item, 0, 0xffffffff));
      if (op > 3 || (op === 3 ? value < 1 || value > 5000 : !isUsage(value) && !(op === 0 && isBluetoothAction(value)))) {
        throw new ConnectionError("無効なマクロ操作を受信しました。");
      }
      return { op, value };
    });
    steps.intervalMs = intervalMs;
    return steps;
  }

  async info() {
    const { values: [count, slots, timeout, status] } = await this.request("INFO", ["INFO"], 4);
    if (!INFO_STATES.has(status)) throw new ConnectionError("キーボードの状態を読み取れませんでした。");
    return {
      count: integer(count, 1, 4096),
      slots: integer(slots, 1, 64),
      timeout: integer(timeout, 10, 200),
      status,
    };
  }

  async layout(count, isCurrent = () => true) {
    const keys = [];
    for (let position = 0; position < count && isCurrent(); position++) {
      const { values } = await this.request(`KEY ${position}`, ["KEY"], 7);
      const [x, y, width, height, rotation, rx, ry] = values.map(value => integer(value, -32768, 32767));
      if (width <= 0 || height <= 0) throw new ConnectionError("無効なキーの寸法を受信しました。");
      keys.push({ position, x, y, width, height, rotation, rx, ry });
    }
    return keys;
  }

  async combos(info, caps) {
    const combos = [];
    for (let slot = 0; slot < info.slots; slot++) {
      let record;
      if (caps.legacy) {
        const { values } = await this.request(`SLOT ${slot}`, ["SLOT"], 3);
        const [first, second, output] = values.map(value => integer(value, 0, 65535));
        if (output) record = { output, timeout: info.timeout, idle: 0, layers: 0, slow: 0, positions: [first, second] };
      } else {
        const { values } = await this.request(`COMBO ${slot}`, ["COMBO"], null);
        const [output, timeout, idle, layers, slow, count, ...positions] =
          values.map(value => integer(value, 0, 0xffffffff));
        if (values.length < 6 || count !== positions.length ||
            (count && (count < 2 || count > caps.maxKeys || timeout < 1 || timeout > 65535 ||
              idle > 65535 || layers >= 2 ** caps.layerCount || slow > 1))) {
          throw new ConnectionError("無効なコンボ設定を受信しました。");
        }
        if (count) record = { output, timeout, idle, layers, slow, positions };
      }
      if (!record) continue;
      if ((!isUsage(record.output) && !caps.actions.has(record.output) && !isBluetoothAction(record.output)) ||
          record.positions.some((position, i, all) => position >= info.count || (i > 0 && position <= all[i - 1]))) {
        throw new ConnectionError("無効なコンボ設定を受信しました。");
      }
      combos.push({ slot, ...record });
    }
    return combos;
  }

  async supportsSessionUnlock() {
    if (this.sessionToken === undefined) {
      try {
        await this.request("SESSION", ["SESSION"]);
        try {
          await this.request("SESSIONWAIT", ["SESSIONWAIT"]);
          this.sessionWaitUnlimited = true;
        } catch (error) {
          if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
        }
        const nonce = crypto.getRandomValues(new Uint8Array(16));
        this.sessionToken = Array.from(nonce, byte => byte.toString(16).padStart(2, "0")).join("");
      } catch (error) {
        if (!(error instanceof ProtocolError && error.code === "UNKNOWN")) throw error;
        this.sessionToken = null;
      }
    }
    return this.sessionToken !== null;
  }

  async unlockSession(onArmed) {
    const token = this.sessionToken;
    const { response } = await this.request(`ARMSESSION ${token}`, ["ARMED", "UNLOCKED"]);
    if (response === "UNLOCKED") return;
    onArmed(this.sessionWaitUnlimited ? "キーボードの ZDKM 解除キーを押してください。" :
      "20秒以内にキーボードの ZDKM 解除キーを押してください。");
    await this.waitForUnlock(`SESSIONAUTH ${token}`, this.sessionWaitUnlimited ? Infinity : LEGACY_UNLOCK_TIMEOUT);
  }

  async write(command, notify, expected = "SAVED") {
    if (await this.supportsSessionUnlock()) {
      await this.unlockSession(notify);
      await this.request(`WRITE ${this.sessionToken} ${command}`, [expected]);
    } else {
      await this.request("ARM", ["ARMED"]);
      notify("20秒以内にキーボードの ZDKM 解除キーを押してください。");
      await this.waitForUnlock("AUTH");
      await this.request(command, [expected]);
    }
  }

  async save(command, notify) {
    await this.write(command, notify);
    notify("保存しました。すべてのキーを離すと適用されます。", "saved");
  }

  async waitForUnlock(query, timeout = LEGACY_UNLOCK_TIMEOUT) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const { response } = await this.request(query, ["LOCKED", "UNLOCKED"]);
      if (response === "UNLOCKED") return;
      await delay(140);
    }
    throw new Error("書き込み許可がタイムアウトしました。もう一度操作してください。");
  }

  close() {
    this.closing ??= this.closeStreams();
    return this.closing;
  }

  async closeStreams() {
    let timer;
    let expired = false;
    const cleanup = async () => {
      // Stop the outstanding read/write before issuing another USB control
      // request. A stalled device may never complete setSignals or close.
      await Promise.allSettled([this.reader.cancel(), this.writer.abort()]);
      if (expired) return;
      this.reader.releaseLock();
      this.writer.releaseLock();
      await this.port.setSignals({ dataTerminalReady: false }).catch(() => {});
      if (expired) return;
      await this.port.close();
    };
    try {
      await Promise.race([cleanup(), new Promise((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(new ConnectionError("USB ポートの切断が完了しません。USB ケーブルを抜き差ししてから再接続してください。"));
        }, 1500);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
}
