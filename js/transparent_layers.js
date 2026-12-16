import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE = "TransparentVideoLayers";
const widget = (node, name) => node.widgets?.find(w => w.name === name);
const executed = new Map();
api.addEventListener("executed", ({ detail }) => {
  if (detail?.node != null) executed.set(String(detail.node), detail.output);
});

function mediaValue(value, seen = new Set()) {
  if (typeof value === "string") {
    if (value.startsWith("/view?")) return value;
    if (value.startsWith("{")) { try { return mediaValue(JSON.parse(value)); } catch {} }
    return "";
  }
  if (!value || typeof value !== "object" || seen.has(value)) return "";
  seen.add(value);
  if (value.filename) return "/view?" + new URLSearchParams({ filename: value.filename, subfolder: value.subfolder || "", type: value.type || "output" });
  for (const child of Object.values(value)) { const found = mediaValue(child, seen); if (found) return found; }
  return "";
}

function upstreamMedia(node, seen = new Set()) {
  if (!node || seen.has(node)) return "";
  seen.add(node);
  const value = mediaValue(node.__comfytvStageApi?.state?.output)
    || mediaValue(executed.get(String(node.id))) || mediaValue(app.nodeOutputs?.[node.id]);
  if (value) return value;
  for (const name of ["asset_url", "video_source", "video", "image"]) {
    const raw = widget(node, name)?.value;
    if (typeof raw === "string" && raw.startsWith("/view?")) return raw;
    if (typeof raw === "string" && /\.(webm|mp4)$/i.test(raw)) {
      if (/^[a-z]:[\\/]/i.test(raw) || raw.startsWith("/")) return raw;
      return "/view?" + new URLSearchParams({ filename: raw, type: "input" });
    }
  }
  for (const input of node.inputs || []) {
    const link = node.graph?.links?.get?.(input.link) ?? node.graph?.links?.[input.link];
    const result = link && upstreamMedia(node.graph.getNodeById(link.origin_id), seen);
    if (result) return result;
  }
  return "";
}

const style = document.createElement("style");
style.textContent = `
.tl-panel {
  --tl-muted: #a1a1aa;
  --tl-border: #44444b;
  --tl-accent: #9a7bd4;
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  padding: 12px;
  overflow: hidden;
  background: #222225;
  color: #eeeef2;
  border-radius: 12px;
  font: 13px system-ui, sans-serif;
  pointer-events: auto;
  user-select: none;
}
.tl-panel, .tl-panel * { box-sizing: border-box; }
.tl-panel > * { flex-shrink: 0; }
.tl-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow: auto;
}
.tl-content > * { flex-shrink: 0; }
.tl-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tl-panel button, .tl-panel input:not([type="range"], [type="checkbox"]) {
  height: 28px;
  border: 1px solid var(--tl-border);
  border-radius: 9px;
  background: transparent;
  color: inherit;
  font: inherit;
}
.tl-panel button { padding: 0 10px; cursor: pointer; }
.tl-panel button:hover { background: #303036; border-color: #5c5c65; }
.tl-panel button:disabled { opacity: .5; cursor: default; }
.tl-panel :is(input, button):focus-visible, .tl-layers:focus-visible {
  outline: 2px solid var(--tl-accent);
  outline-offset: 2px;
}
.tl-panel input[type="number"] {
  height: 23px;
  padding: 0 8px;
  appearance: textfield;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.tl-panel input[type="number"]::-webkit-inner-spin-button { appearance: none; }
.tl-panel input[type="checkbox"] { accent-color: var(--tl-accent); }
.tl-panel input[type="range"] {
  appearance: none;
  flex: 1;
  min-width: 80px;
  height: 21px;
  margin: 0;
  background: transparent;
  cursor: pointer;
}
.tl-panel input[type="range"]::-webkit-slider-runnable-track {
  height: 5px;
  border-radius: 999px;
  background: linear-gradient(to right, var(--tl-accent) var(--tl-fill, 0%), #2a2a2e var(--tl-fill, 0%));
}
.tl-panel input[type="range"]::-webkit-slider-thumb {
  appearance: none;
  width: 16px;
  height: 16px;
  margin-top: -5.5px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px #0007;
}
.tl-panel .tl-primary {
  border-color: #fff;
  background: #624794;
  color: #fff;
  font-weight: 600;
}
.tl-panel .tl-primary:hover { border-color: #fff; background: #624794; filter: brightness(1.08); }
.tl-path { flex: 1; min-width: 120px; padding: 0 8px; }
.tl-hint, .tl-status { color: var(--tl-muted); }
.tl-hint { font-size: 11px; }
.tl-status { overflow-wrap: anywhere; }
.tl-status.tl-error { color: #ffadad; }
.tl-stage {
  position: relative;
  height: 285px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 8px;
  background: #252529;
}
.tl-stage canvas { max-width: 100%; max-height: 100%; width: auto; height: auto; touch-action: none; object-fit: contain; }
.tl-stage[data-background^="checker"] {
  background-color: #f2f2f2;
  background-image: conic-gradient(#d2d2d2 25%, transparent 0 50%, #d2d2d2 0 75%, transparent 0);
  background-size: 20px 20px;
}
.tl-stage[data-background="checker-dark"] {
  background-color: #25252b;
  background-image: conic-gradient(#35353e 25%, transparent 0 50%, #35353e 0 75%, transparent 0);
}
.tl-preview-background { position: absolute; top: 8px; right: 8px; z-index: 1; }
.tl-panel .tl-background-toggle {
  display: grid;
  place-items: center;
  margin-left: auto;
  width: 28px;
  height: 28px;
  padding: 5px;
  color: #333;
  background: #fffffff0;
  border-color: #777;
  border-radius: 6px;
  box-shadow: 0 1px 4px #0004;
}
.tl-panel .tl-background-toggle:hover { background: #fff; }
.tl-background-options {
  margin-top: 5px;
  padding: 7px;
  border: 1px solid var(--tl-border);
  border-radius: 9px;
  background: #252529;
  box-shadow: 0 2px 8px #0005;
}
.tl-background-options:not([hidden]) { display: grid; gap: 5px; }
.tl-background-options button[aria-pressed="true"] { background: #624794; }
.tl-background-options label { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tl-background-options input[type="color"] { width: 34px; padding: 2px; cursor: pointer; }
.tl-bottom {
  display: grid;
  grid-template-columns: minmax(100px, 2fr) minmax(0, 3fr);
  gap: 8px 14px;
  padding: 6px 8px;
  background: #252529;
  border-radius: 9px;
}
.tl-layers { max-height: 170px; overflow: auto; border: 1px solid var(--tl-border); border-radius: 9px; }
.tl-layer { padding: 6px 8px; display: flex; align-items: center; gap: 7px; border-bottom: 1px solid var(--tl-border); cursor: pointer; }
.tl-layer:last-child { border-bottom: 0; }
.tl-layer.selected { background: #493965; }
.tl-layer.drop-target { outline: 1px solid var(--tl-accent); outline-offset: -1px; }
.tl-layer span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 14px; margin-bottom: 6px; }
.tl-fields label, .tl-canvas-settings label { display: flex; align-items: center; gap: 8px; color: var(--tl-muted); }
.tl-fields input[type="number"] { flex: 1; min-width: 0; width: 100%; color: #eeeef2; }
.tl-canvas-settings input[type="number"] { color: #eeeef2; }
.tl-footer { display: flex; align-items: center; gap: 8px; padding-top: 4px; }
.tl-panel .tl-revert { display: inline-grid; place-items: center; width: 32px; flex: 0 0 32px; padding: 0; }
.tl-panel .tl-run {
  display: inline-grid;
  place-items: center;
  margin-left: auto;
  flex: 0 0 46px;
  width: 46px;
  height: 46px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #eeeef2;
  color: #19191d;
}
.tl-panel .tl-run::before {
  content: "";
  width: 24px;
  height: 24px;
  background: currentColor;
  mask: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAQAAAAAYLlVAAACnklEQVR42u2YMWjUUBjH/y/JXZUTEaWgIIgodRUKLq7igYgouLi66C6Ig1roIOJWcBZHFy1FUXAURAc3wUXFQeoghYrUQpPL+zlcXu96zV2TXHIO5rvhuEDy+72X977v3mfQvw1PtUAtUAvUArXA/y4QjHW3kZERQoVrmil8py9kh/yqXMBIQtIBHVZTv/Vd65J8xQWeRf6PhxCXeMlPAEK+8YhTCIPJ+7Ri+L0s4sIm3yHzRRSK4Fu8ByI6CdwSE2GBpwR5FfLiDQ1eASGDYQmBJwg/j0IevMHQ5DkQkR4hsIAIsivkwft4PEsd/VaF+TwK2fEB4vEOeJLZmUMEZQp08Q9GTH7/WoiAG4hGeQIBYi4TvqdwOdssZMXfhmSrZVOI2eBcFoWd8Q3EtVx4gBhYZ3ZnhSz4i8SbSSd7dIBljiH84gIB4jwb2Nx4p/CZQ5vVI7dAgDjDBpaYYhEB75galZ5H42dZS94nYygs4Q1Pz6PwM/wYE+9y48PhizEd7yOO8jV5j+NGBNwZpjAMf6Q0vEtMV9MV0iv+NJ8y571sCh1C2mkKaRV/N29KxbvEtMrM9qywveI3eFE63mWFLxwczArbK/5SJXi3GN8yhde/JYtU/PEUFrf+adu68+9VincK9/tXQv/Wu1nZ5A8mpis9he7JyFesk/ogyZOp+DRqZbSqE1qREe50jKS78kXleMlTrP26Lsl3x3Mjqz06LbqXKg8j1Ja6h1nXH9il5sRaAkbStDxZmW5/ABn90rL2KVRjAgIdNbUiK0/WnY59xAUmGWfdPnD9AU9Wbd3ScbUqHv+aPmpBr5Px9zUouhdaaiRvqYpAUqQ/m7SBDokvKybSGDO9Xspgi8ZMQIBymlR1o7IWqAVqgVqgFigp/gL+4O8DFiLy4gAAAABJRU5ErkJggg==") center / contain no-repeat;
}
.tl-panel .tl-run:hover { background: #fff; }
.tl-panel .tl-run:disabled { cursor: wait; }
`;
document.head.append(style);

function el(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text) element.textContent = text;
  return element;
}

function buildPanel(node) {
  const root = el("div", "tl-panel");
  let layers = [], selected = "video", source = "", info = null, disposed = false, canvasSettings = {};
  let generation = 0, dragging = null, playing = false, raf = 0;
  let sourceImage = null, video = null, pendingLoad = false, lastSource = null, refreshToken = 0;
  let backgroundMode = "checker-light";
  const images = new Map();
  const sourceRow = el("div", "tl-row");
  const sourceInput = el("input", "tl-path"); sourceInput.placeholder = "粘贴 ComfyUI 素材路径并按 Enter";
  const uploadVideo = el("button", "", "导入视频");
  sourceRow.append(sourceInput, uploadVideo);
  const toolbar = el("div", "tl-row");
  const addImage = el("button", "tl-primary", "＋ 添加 PNG");
  toolbar.append(addImage);
  const canvasRow = el("div", "tl-row tl-canvas-settings");
  const canvasWidth = el("input"), canvasHeight = el("input");
  for (const [input, name] of [[canvasWidth, "画布宽"], [canvasHeight, "画布高"]]) {
    input.type = "number"; input.min = "1"; input.max = "16382"; input.step = "1"; input.style.width = "90px";
    input.setAttribute("aria-label", name);
    const label = el("label", "", name + " "); label.append(input); canvasRow.append(label);
  }
  const revert = el("button", "tl-revert");
  revert.type = "button";
  revert.title = "恢复源视频画布及所有图层的原始尺寸和位置";
  revert.setAttribute("aria-label", "还原");
  revert.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2.6 7.4"/><path d="M3 4v7h7"/></svg>';
  const stage = el("div", "tl-stage");
  const canvas = el("canvas"); canvas.width = 572; canvas.height = 220; stage.append(canvas);
  canvas.tabIndex = -1;
  const ctx = canvas.getContext("2d");
  const backgroundControl = el("div", "tl-preview-background");
  const backgroundToggle = el("button", "tl-background-toggle");
  backgroundToggle.title = "预览背景";
  backgroundToggle.setAttribute("aria-label", "预览背景");
  backgroundToggle.setAttribute("aria-expanded", "false");
  backgroundToggle.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="1" fill="none" stroke="currentColor"/><path d="M1 1h7v7H1zM8 8h7v7H8z" fill="currentColor"/></svg>';
  const backgroundOptions = el("div", "tl-background-options");
  backgroundOptions.hidden = true;
  const colorPicker = el("input");
  colorPicker.type = "color";
  colorPicker.value = "#ffffff";
  colorPicker.setAttribute("aria-label", "自定义纯色");
  const backgroundChoices = [
    ["checker-light", el("button", "", "白色棋盘格")],
    ["checker-dark", el("button", "", "黑色棋盘格")],
    ["solid", el("button", "", "纯色背景")],
  ];
  for (const [mode, button] of backgroundChoices) {
    button.onclick = () => { backgroundMode = mode; applyBackground(); save(); };
    backgroundOptions.append(button);
  }
  const colorLabel = el("label", "", "自定义");
  colorLabel.append(colorPicker);
  backgroundOptions.append(colorLabel);
  backgroundControl.append(backgroundToggle, backgroundOptions);
  stage.append(backgroundControl);
  function toggleBackgroundOptions(open) {
    backgroundOptions.hidden = !open;
    backgroundToggle.setAttribute("aria-expanded", String(open));
  }
  function applyBackground() {
    stage.dataset.background = backgroundMode;
    stage.style.backgroundColor = backgroundMode === "solid" ? colorPicker.value : "";
    for (const [mode, button] of backgroundChoices) {
      button.setAttribute("aria-pressed", String(mode === backgroundMode));
    }
  }
  backgroundToggle.onclick = () => toggleBackgroundOptions(backgroundOptions.hidden);
  backgroundControl.onfocusout = event => {
    if (!backgroundControl.contains(event.relatedTarget)) toggleBackgroundOptions(false);
  };
  backgroundControl.onkeydown = event => {
    if (event.key !== "Escape" || backgroundOptions.hidden) return;
    event.stopPropagation();
    toggleBackgroundOptions(false);
    backgroundToggle.focus();
  };
  colorPicker.oninput = () => { backgroundMode = "solid"; applyBackground(); save(); };
  const playback = el("div", "tl-row tl-playback");
  const play = el("button", "", "▶ 播放");
  const frameSlider = el("input"); frameSlider.type = "range"; frameSlider.min = 0; frameSlider.max = 0; frameSlider.value = 0; frameSlider.step = 1;
  frameSlider.setAttribute("aria-label", "预览帧");
  const frameNumber = el("input"); frameNumber.type = "number"; frameNumber.min = 0; frameNumber.max = 0; frameNumber.value = 0; frameNumber.style.width = "72px";
  const dimensions = el("span", "tl-hint", "尚未加载视频");
  playback.append(play, frameSlider, frameNumber, dimensions);
  function setPreviewFrame(index) {
    frameNumber.value = frameSlider.value = String(index);
    const fill = 100 * frameSlider.valueAsNumber / Math.max(1, Number(frameSlider.max));
    frameSlider.style.setProperty("--tl-fill", `${fill}%`);
  }
  const bottom = el("div", "tl-bottom");
  const list = el("div", "tl-layers");
  list.tabIndex = 0;
  list.setAttribute("aria-label", "图层列表");
  const inspector = el("div");
  const fields = el("div", "tl-fields");
  const controls = {};
  for (const [name, label] of [["x", "X"], ["y", "Y"], ["width", "宽"], ["height", "高"], ["opacity", "不透明度 %"]]) {
    const wrap = el("label", "", label); const input = el("input"); input.type = "number"; input.step = "1";
    if (["width", "height"].includes(name)) input.min = "1";
    if (name === "opacity") { input.min = "0"; input.max = "100"; }
    wrap.append(input); fields.append(wrap); controls[name] = input;
    input.addEventListener("change", () => {
      const layer = current(); if (!layer) return;
      let value = Number(input.value); if (!Number.isFinite(value)) return;
      if (name === "opacity") layer.opacity = Math.max(0, Math.min(100, value)) / 100;
      else if (name === "width" || name === "height") {
        value = Math.max(1, Math.round(value));
        if (lock.checked) {
          const other = name === "width" ? "height" : "width";
          layer[other] = Math.max(1, Math.round(layer[other] * value / layer[name]));
        }
        layer[name] = value;
      } else layer[name] = Math.round(value);
      changed(); syncInspector();
    });
  }
  const options = el("div", "tl-row");
  const lock = el("input"); lock.type = "checkbox"; lock.checked = true;
  const lockLabel = el("label", "", "等比缩放 "); lockLabel.prepend(lock);
  options.append(lockLabel);
  inspector.append(fields, options);
  bottom.append(list, inspector);
  const status = el("div", "tl-status", "导入视频或连接上游视频，然后添加 PNG。图层列表顶部为最上层。");
  status.setAttribute("role", "status");
  const hint = el("div", "tl-hint", "拖动图层排序，勾选控制显隐。选中图片后按 Delete 删除。");
  const footer = el("div", "tl-footer");
  const run = el("button", "tl-run");
  run.type = "button";
  run.title = "运行并导出 WebM";
  run.setAttribute("aria-label", run.title);
  footer.append(revert, status, run);
  const content = el("div", "tl-content");
  content.append(sourceRow, toolbar, canvasRow, stage, playback, bottom, hint);
  root.append(content, footer);
  function message(text, error = false) { status.textContent = text; status.classList.toggle("tl-error", error); }
  function current() { return layers.find(l => l.id === selected); }
  function save() {
    widget(node, "layers_json").value = JSON.stringify(layers);
    widget(node, "canvas_json").value = JSON.stringify(canvasSettings);
    node.properties ??= {};
    node.properties.transparentLayers = {
      frame: Number(frameNumber.value), background: backgroundMode, backgroundColor: colorPicker.value,
    };
    node.graph?.setDirtyCanvas?.(true, true);
  }
  function changed() { save(); draw(); }
  run.onclick = async () => {
    const hasLinkedVideo = node.inputs?.some(input => input.name === "video" && input.link != null);
    if (!hasLinkedVideo && !source) {
      message("请先导入或连接视频。", true);
      return;
    }
    save();
    run.disabled = true;
    message("正在提交导出…");
    try {
      const queued = await app.queuePrompt(0, 1, { queueNodeIds: [String(node.id)] });
      message(queued ? "已提交导出。" : "提交导出失败，请查看 ComfyUI 提示。", !queued);
    } catch (error) {
      message(error?.message || "提交导出失败。", true);
    } finally {
      run.disabled = false;
    }
  };
  function applyCanvas() {
    const width = canvasSettings.width || info?.width || 572;
    const height = canvasSettings.height || info?.height || 220;
    canvas.width = width; canvas.height = height;
    canvasWidth.value = String(width); canvasHeight.value = String(height);
    canvasWidth.disabled = canvasHeight.disabled = revert.disabled = !info;
    if (info) {
      const encodedWidth = width + width % 2, encodedHeight = height + height % 2;
      dimensions.textContent = `${width}×${height} · ${info.fps} fps · ${info.frames} 帧`;
      if (width % 2 || height % 2) dimensions.textContent += ` · 导出补边 ${encodedWidth}×${encodedHeight}`;
      dimensions.title = `视频原始尺寸 ${info.width}×${info.height}；画布左上角坐标为 (0,0)`;
    }
  }
  for (const [input, axis] of [[canvasWidth, "width"], [canvasHeight, "height"]]) {
    input.onchange = () => {
      const value = Number(input.value);
      if (!Number.isInteger(value) || value < 1 || value > 16382) {
        message("画布宽高请输入 1–16382 之间的整数。", true); applyCanvas(); return;
      }
      stop(); canvasSettings[axis] = value; applyCanvas(); changed();
      message("画布已调整，图层大小和位置保持原样；画布外区域不会导出。");
    };
  }
  revert.onclick = () => {
    if (!info) return;
    const originals = layers.map(layer => layer.kind === "video" ? info : images.get(layer.source));
    if (originals.some(original => !original)) {
      message("请等图片加载完成后再复位。", true);
      return;
    }
    layers.forEach((layer, index) => {
      const original = originals[index];
      layer.x = layer.y = 0;
      layer.width = layer.kind === "video" ? original.width : original.naturalWidth;
      layer.height = layer.kind === "video" ? original.height : original.naturalHeight;
    });
    stop();
    canvasSettings = {};
    applyCanvas();
    changed();
    syncInspector();
    message("已恢复原始画布和图层尺寸，所有图层坐标已复位到 (0, 0)。");
  };
  function syncInspector() {
    const layer = current();
    for (const [name, input] of Object.entries(controls)) {
      input.disabled = !layer;
      input.value = layer ? name === "opacity" ? Math.round((layer.opacity ?? 1) * 100) : layer[name] ?? 0 : "";
    }
  }
  function renderList() {
    list.replaceChildren();
    for (const layer of [...layers].reverse()) {
      const row = el("div", "tl-layer" + (layer.id === selected ? " selected" : "")); row.draggable = true; row.dataset.layerId = layer.id;
      const eye = el("input"); eye.type = "checkbox"; eye.checked = layer.visible !== false;
      const name = layer.kind === "video" ? "视频" : layer.name || "PNG";
      eye.setAttribute("aria-label", `显示 ${name}`);
      eye.onclick = event => event.stopPropagation();
      eye.onchange = () => { layer.visible = eye.checked; changed(); };
      row.append(eye, el("span", "", name));
      row.onclick = () => {
        selected = layer.id; renderList(); syncInspector(); draw(); list.focus();
      };
      row.ondragstart = event => { event.dataTransfer.setData("application/x-transparent-layer", layer.id); event.dataTransfer.effectAllowed = "move"; };
      row.ondragover = event => {
        if (!event.dataTransfer.types.includes("application/x-transparent-layer")) return;
        event.preventDefault();
        row.classList.add("drop-target");
      };
      row.ondragleave = () => row.classList.remove("drop-target");
      row.ondragend = () => list.querySelector(".drop-target")?.classList.remove("drop-target");
      row.ondrop = event => {
        event.preventDefault();
        row.classList.remove("drop-target");
        const id = event.dataTransfer.getData("application/x-transparent-layer");
        if (id === layer.id) return;
        const moving = layers.find(l => l.id === id); if (!moving) return;
        const from = layers.indexOf(moving), target = layers.indexOf(layer);
        layers.splice(from, 1); layers.splice(target, 0, moving);
        selected = moving.id;
        changed(); renderList(); syncInspector(); list.focus();
      };
      list.append(row);
    }
  }
  function deleteSelectedImage(event) {
    if (event.key !== "Delete") return;
    event.preventDefault();
    event.stopPropagation();
    const layer = current();
    if (event.repeat || layer?.kind !== "image") return;
    layers = layers.filter(item => item !== layer);
    selected = layers.find(item => item.kind === "video")?.id;
    changed(); renderList(); syncInspector(); list.focus();
    message(`已移除图层 ${layer.name || "PNG"}`);
  }
  list.onkeydown = canvas.onkeydown = deleteSelectedImage;
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const layer of layers) {
      if (layer.visible === false) continue;
      const image = layer.kind === "video" ? playing && video?.readyState >= 2 ? video : sourceImage : images.get(layer.source);
      if (!image) continue;
      ctx.globalAlpha = layer.opacity ?? 1;
      ctx.drawImage(image, layer.x || 0, layer.y || 0, layer.width || image.width, layer.height || image.height);
    }
    ctx.globalAlpha = 1;
    const layer = current();
    if (layer && layer.visible !== false) {
      const size = Math.max(5, canvas.width / 100); ctx.strokeStyle = "#52ddff"; ctx.lineWidth = Math.max(1, canvas.width / 600);
      ctx.strokeRect(layer.x, layer.y, layer.width, layer.height);
      ctx.fillStyle = "#52ddff"; ctx.fillRect(layer.x + layer.width - size, layer.y + layer.height - size, size, size);
    }
  }
  function point(event) { const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height }; }
  canvas.onpointerdown = event => {
    if (!info) return;
    stop(); const p = point(event); const active = current(); const size = Math.max(8, canvas.width / 65);
    const resize = active && Math.abs(p.x - active.x - active.width) < size && Math.abs(p.y - active.y - active.height) < size;
    const hit = l => l && l.visible !== false && (l.opacity ?? 1) > 0 && p.x >= l.x && p.y >= l.y && p.x <= l.x + l.width && p.y <= l.y + l.height;
    const layer = resize || hit(active) ? active : [...layers].reverse().find(hit);
    if (!layer) return;
    selected = layer.id; dragging = { ...p, resize, original: { ...layer } };
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId); renderList(); syncInspector(); draw();
  };
  canvas.onpointermove = event => {
    if (!dragging) return;
    const p = point(event), layer = current(), old = dragging.original;
    if (dragging.resize) {
      layer.width = Math.max(1, Math.round(old.width + p.x - dragging.x));
      layer.height = lock.checked ? Math.max(1, Math.round(old.height * layer.width / old.width)) : Math.max(1, Math.round(old.height + p.y - dragging.y));
    } else { layer.x = Math.round(old.x + p.x - dragging.x); layer.y = Math.round(old.y + p.y - dragging.y); }
    changed(); syncInspector();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { dragging = null; };
  async function post(path, body, binary = false) {
    const response = await api.fetchApi("/comfytv/transparent_layers/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error || `请求失败 ${response.status}`); }
    return binary ? response.blob() : response.json();
  }
  function mediaURL(value) { return api.apiURL("/comfytv/transparent_layers/media?" + new URLSearchParams({ source: value })); }
  async function loadImages() {
    await Promise.all(layers.filter(l => l.kind === "image").map(async layer => {
      if (images.has(layer.source)) return;
      const image = new Image(); image.src = mediaURL(layer.source);
      await image.decode(); if (!disposed) images.set(layer.source, image);
    })); draw();
  }
  async function seek(index) {
    if (!info || !source) return;
    const token = ++refreshToken;
    const number = Math.max(0, Math.min(info.frames - 1, Math.round(Number(index) || 0)));
    setPreviewFrame(number);
    save();
    if (video) video.currentTime = number / info.fps;
    try {
      const blob = await post("frame", { source, frame: number }, true);
      const bitmap = await createImageBitmap(blob);
      if (token !== refreshToken || disposed) { bitmap.close(); return; }
      sourceImage?.close?.(); sourceImage = bitmap; draw();
    } catch (error) { message(error.message, true); }
  }
  function stop() { playing = false; cancelAnimationFrame(raf); video?.pause(); play.textContent = "▶ 播放"; }
  function animate() {
    if (!playing || disposed) return;
    const index = Math.min(info.frames - 1, Math.floor(video.currentTime * info.fps));
    setPreviewFrame(index);
    draw();
    raf = requestAnimationFrame(animate);
  }
  play.onclick = async () => {
    if (playing) { stop(); await seek(frameNumber.value); return; }
    if (!video || !info) return;
    video.currentTime = Number(frameNumber.value) / info.fps;
    try { await video.play(); playing = true; play.textContent = "⏸ 暂停"; animate(); } catch (error) { message(error.message, true); }
  };
  frameSlider.oninput = () => { stop(); setPreviewFrame(frameSlider.value); };
  frameSlider.onchange = () => seek(frameSlider.value);
  frameNumber.onchange = () => { stop(); seek(frameNumber.value); };
  function connectedSource() {
    const input = node.inputs?.find(i => i.name === "video");
    const link = node.graph?.links?.get?.(input?.link) ?? node.graph?.links?.[input?.link];
    return link ? upstreamMedia(node.graph.getNodeById(link.origin_id)) : "";
  }
  async function load(force = false) {
    const connected = connectedSource(), next = connected || widget(node, "video_source")?.value || "";
    sourceInput.disabled = !!connected;
    if (!next || (!force && next === lastSource) || pendingLoad) return;
    pendingLoad = true; const token = ++generation; stop(); message("正在读取视频…");
    try {
      const metadata = await post("info", { source: next });
      if (disposed || token !== generation) return;
      if (!["vp8", "vp9"].includes(metadata.codec)) throw new Error("请导入 VP8 / VP9 WebM 视频。");
      source = next; sourceInput.value = next; info = metadata; lastSource = next;
      applyCanvas();
      let layer = layers.find(l => l.kind === "video");
      if (!layer) { layer = { id: "video", kind: "video", x: 0, y: 0, opacity: 1, visible: true }; layers.push(layer); }
      layer.width ??= info.width; layer.height ??= info.height;
      frameNumber.max = frameSlider.max = info.frames - 1;
      video?.pause(); video = document.createElement("video"); video.muted = true; video.preload = "auto"; video.playsInline = true; video.src = mediaURL(source);
      video.onended = () => { stop(); seek(info.frames - 1); }; video.load();
      await loadImages(); renderList(); syncInspector(); save(); await seek(frameNumber.value); message("已加载。图层列表顶部为最上层；运行节点导出 VP8。");
    } catch (error) {
      lastSource = next; source = ""; info = null;
      sourceImage?.close?.(); sourceImage = null; dimensions.textContent = "加载失败"; draw(); message(error.message, true);
    }
    finally { pendingLoad = false; }
  }
  sourceInput.onkeydown = event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    widget(node, "video_source").value = sourceInput.value.trim();
    lastSource = null;
    load(true);
  };
  async function choose(accept, multiple, handler) {
    const input = el("input"); input.type = "file"; input.accept = accept; input.multiple = multiple;
    input.onchange = async () => {
      try { for (const file of input.files) {
        message(`正在导入 ${file.name}…`); const data = new FormData(); data.append("file", file);
        const response = await api.fetchApi("/comfytv/transparent_layers/upload", { method: "POST", body: data });
        const result = await response.json(); if (!response.ok) throw new Error(result.error || "上传失败");
        await handler(result);
      } } catch (error) { message(error.message, true); }
    }; input.click();
  }
  uploadVideo.onclick = () => choose(".webm", false, async result => {
    widget(node, "video_source").value = result.source;
    // Importing a new video keeps image placement, resetting only the video to its natural size.
    const layer = layers.find(l => l.kind === "video");
    if (layer) { layer.width = result.width; layer.height = result.height; layer.x = layer.y = 0; }
    lastSource = null; await load(true);
  });
  addImage.onclick = () => choose(".png", true, async result => {
    const layer = { id: crypto.randomUUID(), kind: "image", source: result.source, name: result.name,
      x: 0, y: 0, width: result.width, height: result.height, opacity: 1, visible: true };
    const index = layers.findIndex(l => l.kind === "video"); layers.splice(Math.max(0, index), 0, layer);
    selected = layer.id; await loadImages(); changed(); renderList(); syncInspector(); message(`已添加 ${result.name}`);
  });
  root.sync = () => {
    try { canvasSettings = JSON.parse(widget(node, "canvas_json")?.value || "{}"); }
    catch { canvasSettings = {}; }
    try { layers = JSON.parse(widget(node, "layers_json")?.value || "[]"); if (!Array.isArray(layers)) throw Error("图层数据无效"); }
    catch (error) { message(error.message, true); return; }
    if (!layers.some(l => l.kind === "video")) layers.push({ id: "video", kind: "video", x: 0, y: 0, opacity: 1, visible: true });
    selected = layers.find(l => l.kind === "video")?.id || layers[0]?.id;
    const settings = node.properties?.transparentLayers || {};
    setPreviewFrame(settings.frame || 0);
    const previousBackground = settings.background;
    const legacyColor = { black: "#000000", white: "#ffffff" }[previousBackground];
    backgroundMode = legacyColor ? "solid" : previousBackground === "checker-dark" || previousBackground === "solid"
      ? previousBackground : "checker-light";
    colorPicker.value = legacyColor || settings.backgroundColor || "#ffffff";
    toggleBackgroundOptions(false);
    applyBackground();
    applyCanvas(); renderList(); syncInspector(); lastSource = null; loadImages().catch(e => message(e.message, true)); load(true);
  };
  root.load = load;
  const timer = setInterval(() => load(), 1000);
  root.dispose = () => {
    disposed = true; generation++; refreshToken++; stop(); clearInterval(timer); sourceImage?.close?.();
    if (video) { video.removeAttribute("src"); video.load(); }
    images.clear();
  };
  return root;
}

app.registerExtension({
  name: "ComfyUI.TransparentVideoLayers",
  nodeCreated(node) {
    if (String(node.comfyClass || node.type) !== NODE || node.__transparentLayers) return;
    if (!widget(node, "canvas_json")) node.addWidget("text", "canvas_json", "{}", () => {});
    const panel = buildPanel(node); node.__transparentLayers = panel;
    node.addDOMWidget("transparent_layers_panel", "transparent_layers_panel", panel,
      { getMinHeight: () => 600, hideOnZoom: false, serialize: false });
    for (const control of node.widgets || []) {
      if (["video_source", "layers_json", "canvas_json"].includes(control.name)) { control.type = "hidden"; control.computeSize = () => [0, -4]; }
    }
    const configure = node.onConfigure;
    node.onConfigure = function(...args) { configure?.apply(this, args); queueMicrotask(() => panel.sync()); };
    const connections = node.onConnectionsChange;
    node.onConnectionsChange = function(...args) { connections?.apply(this, args); panel.load(); };
    const removed = node.onRemoved;
    node.onRemoved = function(...args) { panel.dispose(); removed?.apply(this, args); };
    queueMicrotask(() => { node.setSize([820, Math.max(730, node.size?.[1] || 0)]); panel.sync(); });
  },
});
