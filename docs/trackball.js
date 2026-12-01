export const defaultTrackballSettings = () => [1, 1, 1, 1, 0];
export const sameTrackballSettings = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

export function validTrackballSettings(values, mode) {
  return Array.isArray(values) && values.length === 5 &&
    values.every((value, i) => Number.isInteger(value) && value >= (i === 4 ? 0 : 1) && value <= (i === 4 ? 31 : 16)) &&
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
      result("動作に反映しました。「保存」で電源を切った後も保持します。");
    });
  }

  function ratio(item, title, offset) {
    const label = document.createElement("label");
    label.className = "trackball-field";
    label.append(document.createTextNode(title));
    const select = document.createElement("select");
    select.setAttribute("aria-label", `${item.label}：${title}`);
    const presets = [[1, 16], [1, 8], [1, 4], [1, 2], [3, 4], [1, 1], [5, 4], [3, 2], [2, 1], [3, 1], [4, 1], [8, 1], [16, 1]];
    const current = item.current.slice(offset, offset + 2);
    if (!presets.some(pair => pair.every((value, i) => value === current[i]))) presets.push(current);
    for (const [mul, div] of presets) {
      const value = `${mul}/${div}`;
      select.add(new Option(`${Number((mul / div).toFixed(4))} 倍${mul === div ? "（基準）" : ""}`, value,
        false, value === current.join("/")));
    }
    select.addEventListener("change", () => {
      const values = [...item.current];
      values.splice(offset, 2, ...select.value.split("/").map(Number));
      preview(item, values);
    });
    label.append(select);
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
