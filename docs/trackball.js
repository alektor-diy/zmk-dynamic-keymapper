export const defaultTrackballSettings = () => [1, 1, 1, 1, 0];
export const sameTrackballSettings = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

export function validTrackballSettings(values, mode) {
  return Array.isArray(values) && values.length === 5 &&
    values.every((value, i) => Number.isInteger(value) && value >= (i === 4 ? 0 : 1) && value <= (i === 4 ? 31 : 30)) &&
    Boolean(mode & 1 || values[0] === 1 && values[1] === 1 && !(values[4] & 7)) &&
    Boolean(mode & 2 || values[2] === 1 && values[3] === 1 && !(values[4] & 24));
}

export function setupTrackballs({ elements, state, run, notice }) {
  let records = [];
  let failed = false;
  const list = elements["trackball-list"];
  const status = elements["trackball-result"];
  const dirty = () => records.some(item => !sameTrackballSettings(item.saved, item.current));

  function result(message = "", kind = "info") {
    status.textContent = message;
    status.hidden = !message;
    status.dataset.kind = kind;
  }

  function refresh() {
    const { device, busy, info } = state();
    const blocked = busy || info?.status === "loading";
    const available = Boolean(device && records.length);
    list.hidden = !available;
    elements["trackball-empty"].hidden = available;
    const changed = dirty();
    elements["trackball-nav-dirty"].hidden = !changed;
    const marker = elements["trackball-draft-state"];
    marker.hidden = !available;
    marker.dataset.dirty = String(changed);
    marker.textContent = changed ? "未保存の変更あり" : "保存済み";
    const control = elements["show-trackball"];
    if (changed) control.setAttribute("aria-label", "トラックボール（未保存の変更あり）");
    else control.removeAttribute("aria-label");
    for (const node of list.querySelectorAll("select, input, button")) node.disabled = blocked || !available || failed;
    elements["trackball-actions"].hidden = !available;
    elements["trackball-refresh"].disabled = busy || !available;
    elements["trackball-save"].disabled = blocked || !available || !changed || failed;
    elements["trackball-cancel"].disabled = blocked || !available || !changed || failed;
  }

  function write(operation) {
    void run(async attached => {
      await operation(attached);
      if (attached === state().device) refresh();
    }, error => {
      failed = true;
      result(`設定の反映を確認できませんでした。再読み込みして現在の状態を確認してください。 ${error.message}`, "error");
      return error.message;
    });
  }

  function preview(item, values) {
    result();
    write(async attached => {
      await attached.previewTrackball(item.id, values, message => notice(message));
      if (attached !== state().device) return;
      item.current = values;
      result("動作に反映しました。「設定を保存」で電源を切った後も保持します。");
    });
  }

  function ratio(item, title, offset) {
    const label = document.createElement("div");
    label.className = "trackball-field";
    const heading = document.createElement("span");
    heading.textContent = "速度";
    const slider = document.createElement("input");
    slider.type = "range";
    const number = document.createElement("input");
    number.type = "number";
    for (const input of [slider, number]) {
      input.min = "0.1";
      input.max = "3";
      input.step = "0.1";
      input.setAttribute("aria-label", `${item.label}：${title}${input === slider ? "（スライダー）" : "（倍率）"}`);
    }
    const current = item.current[offset] / item.current[offset + 1];
    number.value = String(Number(current.toFixed(4)));
    slider.value = String(Math.max(0.1, Math.min(3, Math.round(current * 10) / 10)));
    const unit = document.createElement("span");
    unit.textContent = "倍";
    const entry = document.createElement("div");
    entry.className = "trackball-ratio-number";
    entry.append(number, unit);
    const hint = document.createElement("small");
    hint.className = "trackball-ratio-hint";
    hint.textContent = "0.1〜3.0倍・0.1刻み（1.0倍が基準）";
    if (current < 0.1 || current > 3 || Math.abs(current * 10 - Math.round(current * 10)) > 1e-8) {
      hint.textContent += `。現在の倍率 ${number.value}倍は、操作するまで維持します。`;
    }
    function apply(input) {
      const value = Number(input.value);
      const tenths = Math.round(value * 10);
      const valid = input.value.trim() !== "" && Number.isFinite(value) && value >= 0.1 && value <= 3 &&
        Math.abs(value * 10 - tenths) < 1e-8;
      input.setCustomValidity(valid ? "" : "0.1〜3.0倍の範囲で、0.1刻みで入力してください。");
      if (!valid) { input.reportValidity(); return; }
      number.value = (tenths / 10).toFixed(1);
      number.setCustomValidity("");
      slider.value = number.value;
      hint.textContent = "0.1〜3.0倍・0.1刻み（1.0倍が基準）";
      let mul = tenths, div = 10;
      for (let factor = Math.min(mul, div); factor > 1; --factor) {
        if (mul % factor === 0 && div % factor === 0) { mul /= factor; div /= factor; break; }
      }
      const values = [...item.current];
      values.splice(offset, 2, mul, div);
      if (sameTrackballSettings(values, item.current)) return;
      preview(item, values);
    }
    slider.addEventListener("input", () => {
      number.value = Number(slider.value).toFixed(1);
      number.setCustomValidity("");
    });
    slider.addEventListener("change", () => apply(slider));
    number.addEventListener("input", () => number.setCustomValidity(""));
    number.addEventListener("change", () => apply(number));
    label.append(heading, slider, entry, hint);
    return label;
  }

  function toggle(item, title, flag) {
    const label = document.createElement("label");
    label.className = "trackball-toggle";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(item.current[4] & flag);
    input.setAttribute("aria-label", `${item.label}：${title}`);
    input.addEventListener("change", () => {
      const values = [...item.current];
      values[4] = input.checked ? values[4] | flag : values[4] & ~flag;
      preview(item, values);
    });
    label.append(input, document.createTextNode(title));
    return label;
  }

  function draw() {
    list.replaceChildren();
    for (const item of records) {
      const card = document.createElement("section");
      card.className = "panel trackball-card";
      const heading = document.createElement("h2");
      heading.textContent = item.label;
      card.append(heading);
      for (const [mode, title] of [[1, "カーソル"], [2, "スクロール"]]) {
        if (!(item.mode & mode)) continue;
        const group = document.createElement("fieldset");
        const legend = document.createElement("legend");
        legend.textContent = title;
        group.append(legend, ratio(item, `${title}の速度`, mode === 1 ? 0 : 2));
        const toggles = document.createElement("div");
        toggles.className = "trackball-toggles";
        for (const [label, flag] of mode === 1 ?
          [["左右を反転", 1], ["上下を反転", 2], ["X/Y軸を入れ替える", 4]] :
          [["横スクロールを反転", 8], ["縦スクロールを反転", 16]]) toggles.append(toggle(item, label, flag));
        group.append(toggles);
        card.append(group);
      }
      list.append(card);
    }
    refresh();
  }

  elements["trackball-save"].addEventListener("click", () => write(async attached => {
    result();
    for (const item of records) {
      if (sameTrackballSettings(item.saved, item.current)) continue;
      const values = [...item.current];
      await attached.save(`TRACKBALLSET ${item.id} ${values.join(" ")}`, message => notice(message));
      if (attached !== state().device) return;
      item.saved = values;
    }
    result("トラックボールの設定を保存しました。", "success");
  }));
  elements["trackball-cancel"].addEventListener("click", () => write(async attached => {
    for (const item of records) {
      if (sameTrackballSettings(item.saved, item.current)) continue;
      await attached.revertTrackball(item.id, message => notice(message));
      if (attached !== state().device) return;
      item.current = [...item.saved];
    }
    draw();
    result("保存済みの設定に戻しました。");
  }));
  elements["trackball-refresh"].addEventListener("click", () => write(async attached => {
    const next = await attached.trackballs();
    if (attached !== state().device) return;
    records = next;
    failed = false;
    draw();
    result("現在の設定を読み込みました。");
  }));

  return {
    refresh, hasDraft: dirty,
    setConnection(items = []) {
      records = items.map(item => ({ ...item, saved: [...item.saved], current: [...item.current] }));
      failed = false;
      result();
      draw();
    },
  };
}
