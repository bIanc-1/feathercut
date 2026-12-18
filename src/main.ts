import "./styles.css";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { CropController } from "./crop";
import { byId } from "./dom";
import {
  buildExportRequest,
  cancelExport,
  chooseOutputPath,
  cleanupTemp,
  isSameAsSource,
  listenProgress,
  stageText,
  startExport,
  statusStage,
  type ExportProgress,
} from "./exporter";
import { baseName, clamp, formatTime } from "./format";
import { fitContentRect, type Rect } from "./geometry";
import { isSupportedVideoPath, needsProxy, SUPPORTED_EXTENSIONS } from "./media";
import { isTypingTarget, shortcutAction } from "./shortcuts";
import {
  applyAspectPreset,
  applyResolutionPreset,
  cropApplied,
  cropInSourcePixels,
  exportHint,
  loadMediaIntoState,
  MIN_TRIM,
  outputDimensions,
  resetCrop,
  resetResize,
  setOutputHeight,
  setOutputWidth,
  state,
  type MediaInfo,
} from "./state";
import { strings } from "./strings";
import { Timeline } from "./timeline";

// ---- DOM ----------------------------------------------------------------

const emptyView = byId<HTMLElement>("empty-view");
const editorView = byId<HTMLElement>("editor-view");
const dropZone = byId<HTMLButtonElement>("drop-zone");
const openBtn = byId<HTMLButtonElement>("open-btn");
const fileName = byId<HTMLSpanElement>("file-name");
const dragOverlay = byId<HTMLDivElement>("drag-overlay");

const previewStage = byId<HTMLDivElement>("preview-stage");
const video = byId<HTMLVideoElement>("preview");
const previewStatus = byId<HTMLDivElement>("preview-status");
const previewStatusText = byId<HTMLSpanElement>("preview-status-text");
const currentTimeEl = byId<HTMLSpanElement>("current-time");
const durationEl = byId<HTMLSpanElement>("duration");
const sourceMeta = byId<HTMLSpanElement>("source-meta");
const proxyBadge = byId<HTMLSpanElement>("proxy-badge");

const playBtn = byId<HTMLButtonElement>("play-btn");
const playIcon = byId<HTMLSpanElement>("play-icon");
const playLabel = byId<HTMLSpanElement>("play-label");
const handleStart = byId<HTMLDivElement>("handle-start");
const handleEnd = byId<HTMLDivElement>("handle-end");

const aspectPresets = byId<HTMLDivElement>("aspect-presets");
const aspectButtons = Array.from(aspectPresets.querySelectorAll<HTMLButtonElement>("button"));
const cropOutput = byId<HTMLElement>("crop-output");
const cropReset = byId<HTMLButtonElement>("crop-reset");
const outWidth = byId<HTMLInputElement>("out-width");
const outHeight = byId<HTMLInputElement>("out-height");
const aspectLock = byId<HTMLButtonElement>("aspect-lock");
const presetButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".chip[data-preset]"));
const resizeReset = byId<HTMLButtonElement>("resize-reset");
const codecSelect = byId<HTMLSelectElement>("codec");
const audioToggle = byId<HTMLButtonElement>("audio-toggle");
const audioLabel = byId<HTMLSpanElement>("audio-label");
const copyHint = byId<HTMLSpanElement>("copy-hint");
const preciseRow = byId<HTMLLabelElement>("precise-row");
const preciseCut = byId<HTMLInputElement>("precise-cut");
const exportBtn = byId<HTMLButtonElement>("export-btn");

const exportPanel = byId<HTMLDivElement>("export-panel");
const exportTitle = byId<HTMLSpanElement>("export-title");
const exportPercent = byId<HTMLSpanElement>("export-percent");
const exportProgress = byId<HTMLDivElement>("export-progress");
const exportDetail = byId<HTMLSpanElement>("export-detail");
const cancelExportBtn = byId<HTMLButtonElement>("cancel-export");

const toast = byId<HTMLDivElement>("toast");
const toastText = byId<HTMLSpanElement>("toast-text");
const toastClose = byId<HTMLButtonElement>("toast-close");

// ---- Module state -------------------------------------------------------

let timeline: Timeline | null = null;
let cropController: CropController | null = null;
let rafId: number | null = null;
let fallbackRunning = false;
let toastTimer: number | null = null;

// ---- Small helpers ------------------------------------------------------

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

function showToast(message: string, kind: "info" | "error" | "success" = "info"): void {
  toastText.textContent = message;
  toast.dataset.kind = kind;
  toast.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, kind === "error" ? 9000 : 6000);
}

function hideToast(): void {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  toast.hidden = true;
}

function showPreviewStatus(text: string): void {
  previewStatusText.textContent = text;
  previewStatus.hidden = false;
}

function hidePreviewStatus(): void {
  previewStatus.hidden = true;
}

function applyStaticStrings(): void {
  document.title = strings.appName;
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((element) => {
    const key = element.dataset.i18n as keyof typeof strings | undefined;
    if (!key) return;
    const value = strings[key];
    if (typeof value === "string") element.textContent = value;
  });
  aspectLock.title = strings.lockAspect;
  aspectLock.setAttribute("aria-label", strings.lockAspect);
  cropReset.title = strings.cropResetTitle;
  cropReset.setAttribute("aria-label", strings.cropResetTitle);
  handleStart.setAttribute("aria-label", strings.start);
  handleEnd.setAttribute("aria-label", strings.end);
  toastClose.setAttribute("aria-label", strings.close);
}

// ---- Layout -------------------------------------------------------------

function getContentBox(): Rect | null {
  if (!state.media) return null;
  const width = previewStage.clientWidth;
  const height = previewStage.clientHeight;
  if (width <= 0 || height <= 0) return null;
  return fitContentRect(
    { width, height },
    { width: state.media.displayWidth, height: state.media.displayHeight },
  );
}

function layoutStage(): void {
  const box = getContentBox();
  if (!box) {
    video.style.visibility = "hidden";
    return;
  }
  video.style.left = `${box.x}px`;
  video.style.top = `${box.y}px`;
  video.style.width = `${box.width}px`;
  video.style.height = `${box.height}px`;
  video.style.visibility = state.previewPath ? "visible" : "hidden";
}

// ---- Playback -----------------------------------------------------------

function stopLoop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function tick(): void {
  rafId = null;
  if (!state.playing) return;

  const end = state.trim.end;
  const time = video.currentTime;
  if (time >= end - 0.0005) {
    state.playing = false;
    video.pause();
    state.currentTime = clamp(end, 0, state.duration);
    try {
      video.currentTime = state.currentTime;
    } catch {
      // Ignore a seek before metadata is ready.
    }
    renderTransport();
    return;
  }

  state.currentTime = clamp(time, 0, state.duration);
  renderTransport();
  rafId = requestAnimationFrame(tick);
}

function startLoop(): void {
  if (rafId === null) rafId = requestAnimationFrame(tick);
}

function renderTransport(): void {
  currentTimeEl.textContent = formatTime(state.currentTime);
  durationEl.textContent = formatTime(state.duration);
  playIcon.classList.toggle("pause", state.playing);
  playLabel.textContent = state.playing ? strings.pause : strings.play;
  playBtn.setAttribute("aria-label", state.playing ? strings.pause : strings.play);
  playBtn.setAttribute("aria-pressed", String(state.playing));
  timeline?.renderTransport();
}

function applySeek(time: number): void {
  state.currentTime = clamp(time, 0, state.duration);
  if (state.previewPath) {
    try {
      video.currentTime = state.currentTime;
    } catch {
      // Ignore if the media is not seekable yet.
    }
  }
  renderTransport();
}

async function togglePlay(): Promise<void> {
  if (!state.media || state.busy || state.exporting) return;

  if (state.playing) {
    video.pause();
    return;
  }
  if (video.readyState < 2) return;

  const startAt =
    state.currentTime < state.trim.start - 0.001 || state.currentTime >= state.trim.end - 0.02
      ? state.trim.start
      : state.currentTime;
  state.currentTime = startAt;
  try {
    video.currentTime = startAt;
  } catch {
    // Ignore.
  }
  renderTransport();

  try {
    await video.play();
  } catch {
    state.playing = false;
    stopLoop();
    renderTransport();
  }
}

function setStartAtPlayhead(): void {
  if (!state.media || state.busy || state.exporting) return;
  const minTrim = Math.min(MIN_TRIM, Math.max(0.01, state.duration));
  const time = clamp(state.currentTime, 0, Math.max(0, state.duration - minTrim));
  let end = state.trim.end;
  if (time > end - minTrim) end = Math.min(state.duration, time + minTrim);
  state.trim.end = end;
  state.trim.start = clamp(time, 0, Math.max(0, end - minTrim));
  if (state.currentTime < state.trim.start || state.currentTime > state.trim.end) {
    applySeek(clamp(state.currentTime, state.trim.start, state.trim.end));
  }
  render();
}

function setEndAtPlayhead(): void {
  if (!state.media || state.busy || state.exporting) return;
  const minTrim = Math.min(MIN_TRIM, Math.max(0.01, state.duration));
  const time = clamp(state.currentTime, minTrim, state.duration);
  let start = state.trim.start;
  if (time < start + minTrim) start = Math.max(0, time - minTrim);
  state.trim.start = Math.min(start, Math.max(0, time - minTrim));
  state.trim.end = time;
  render();
}

function detachVideo(): void {
  try {
    video.pause();
  } catch {
    // Ignore.
  }
  video.removeAttribute("src");
  video.load();
  state.playing = false;
  stopLoop();
}

/**
 * Attach a file through the Tauri asset protocol (streamed by WebView2, never
 * loaded into app memory) and wait for its first frame or an error.
 */
function attachSource(path: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    detachVideo();
    let settled = false;

    const cleanup = () => {
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("error", onError);
      window.clearTimeout(timer);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const onLoaded = () => {
      if (video.videoWidth <= 0 || video.videoHeight <= 0) finish(new Error("media_invalid"));
      else finish();
    };
    const onError = () => finish(new Error("media_error"));
    const timer = window.setTimeout(() => finish(new Error("media_timeout")), timeoutMs);

    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("error", onError);
    video.src = convertFileSrc(path);
    video.load();
  });
}

async function fallbackToProxy(): Promise<void> {
  const media = state.media;
  if (!media || state.usingProxy || state.busy || state.exporting || fallbackRunning) return;

  fallbackRunning = true;
  state.busy = true;
  state.playing = false;
  stopLoop();
  showPreviewStatus(strings.previewPreparing);
  render();

  try {
    const proxyPath = await invoke<string>("prepare_preview", { path: media.path });
    if (state.media !== media) return;

    state.previewPath = proxyPath;
    state.usingProxy = true;
    showPreviewStatus(strings.previewLoading);
    render();
    await attachSource(proxyPath, 8000);
    if (state.media !== media) return;

    video.muted = !state.audio;
    const resumeAt = clamp(state.currentTime, 0, state.duration);
    try {
      video.currentTime = resumeAt;
    } catch {
      // Ignore.
    }
    state.busy = false;
    hidePreviewStatus();
    layoutStage();
    render();
  } catch (error) {
    if (state.media === media) {
      state.busy = false;
      hidePreviewStatus();
      render();
      showToast(`${strings.errorProxy} ${errorMessage(error)}`, "error");
    }
  } finally {
    fallbackRunning = false;
  }
}

// ---- Opening files ------------------------------------------------------

function resetToEmpty(): void {
  state.media = null;
  state.previewPath = null;
  state.usingProxy = false;
  state.duration = 0;
  state.currentTime = 0;
  state.playing = false;
  state.busy = false;
  state.trim = { start: 0, end: 0 };
  state.crop = { x: 0, y: 0, w: 1, h: 1 };
  state.aspect = null;
  state.resize = { width: 0, height: 0, explicit: false, locked: true };
  state.codec = null;
  state.audio = true;
  state.preciseCut = false;
  detachVideo();
}

async function openVideo(path: string): Promise<void> {
  if (state.exporting || state.busy) return;
  if (!isSupportedVideoPath(path)) {
    showToast(strings.errorUnsupported, "error");
    return;
  }

  state.busy = true;
  render();
  let resetDone = false;
  let attached = false;

  try {
    const media = await invoke<MediaInfo>("probe_video", { path });
    if (!state.busy) return;

    detachVideo();
    loadMediaIntoState(media, "", false);
    state.busy = true;
    resetDone = true;
    render();

    if (needsProxy(media)) {
      showPreviewStatus(strings.previewPreparing);
      const proxyPath = await invoke<string>("prepare_preview", { path });
      if (!state.media) return;

      state.previewPath = proxyPath;
      state.usingProxy = true;
      showPreviewStatus(strings.previewLoading);
      render();
      await attachSource(proxyPath, 8000);
    } else {
      state.previewPath = path;
      state.usingProxy = false;
      showPreviewStatus(strings.previewLoading);
      try {
        await attachSource(path, 3500);
      } catch {
        if (!state.media) return;
        showPreviewStatus(strings.previewPreparing);
        const proxyPath = await invoke<string>("prepare_preview", { path });
        if (!state.media) return;

        state.previewPath = proxyPath;
        state.usingProxy = true;
        render();
        showPreviewStatus(strings.previewLoading);
        await attachSource(proxyPath, 8000);
      }
    }

    if (!state.media) return;
    attached = true;
    state.busy = false;
    state.currentTime = 0;
    video.muted = !state.audio;
    try {
      video.currentTime = 0;
    } catch {
      // Ignore.
    }
    hidePreviewStatus();
    layoutStage();
    render();
  } catch (error) {
    state.busy = false;
    hidePreviewStatus();
    if (resetDone && !attached) resetToEmpty();
    layoutStage();
    render();

    const raw = errorMessage(error);
    if (
      raw.includes("preview_failed") ||
      raw.includes("proxy_failed") ||
      raw.includes("media_")
    ) {
      showToast(`${strings.errorProxy} ${raw}`, "error");
    } else if (
      raw.includes("ffprobe") ||
      raw.includes("no_video") ||
      raw.includes("invalid_") ||
      raw.includes("duration") ||
      raw.includes("dimensions")
    ) {
      showToast(`${strings.errorProbe} ${raw}`, "error");
    } else {
      showToast(`${strings.errorOpen} ${raw}`, "error");
    }
  }
}

async function pickFile(): Promise<void> {
  if (state.exporting || state.busy) return;
  try {
    const selected = await open({
      title: strings.openAnother,
      multiple: false,
      directory: false,
      filters: [{ name: strings.fileFilterVideo, extensions: [...SUPPORTED_EXTENSIONS] }],
    });
    if (typeof selected === "string") {
      void openVideo(selected);
    } else if (Array.isArray(selected) && typeof selected[0] === "string") {
      void openVideo(selected[0]);
    }
  } catch (error) {
    showToast(`${strings.errorOpen} ${errorMessage(error)}`, "error");
  }
}

// ---- Rendering ----------------------------------------------------------

function ratioForButton(button: HTMLButtonElement): number | null {
  const raw = button.dataset.ratio ?? "free";
  if (raw === "free") return null;
  const [w, h] = raw.split(":").map(Number);
  return h > 0 ? w / h : null;
}

function isAspectActive(button: HTMLButtonElement): boolean {
  const ratio = ratioForButton(button);
  if (ratio === null) return state.aspect === null;
  return state.aspect !== null && Math.abs(state.aspect - ratio) < 0.0001;
}

function renderResizeFields(disable: boolean): void {
  const out = state.media ? outputDimensions(state) : null;
  outWidth.disabled = disable;
  outHeight.disabled = disable;
  aspectLock.disabled = disable;

  if (!out) {
    if (document.activeElement !== outWidth) outWidth.value = "";
    if (document.activeElement !== outHeight) outHeight.value = "";
    return;
  }
  if (document.activeElement !== outWidth) outWidth.value = String(out.width);
  if (document.activeElement !== outHeight) outHeight.value = String(out.height);
}

function render(): void {
  const media = state.media;
  const hasMedia = media !== null;
  const controlsDisabled = !hasMedia || state.busy || state.exporting;

  emptyView.hidden = hasMedia;
  editorView.hidden = !hasMedia;
  openBtn.hidden = !hasMedia;
  openBtn.disabled = state.exporting || state.busy;
  fileName.textContent = media ? baseName(media.path) : "";
  fileName.title = media ? media.path : "";

  if (media) {
    sourceMeta.textContent = strings.sourceMeta(
      media.displayWidth,
      media.displayHeight,
      media.videoCodec,
    );
    proxyBadge.hidden = !state.usingProxy;
    const crop = cropInSourcePixels(state);
    cropOutput.textContent = crop ? strings.outputSize(crop.width, crop.height) : "—";
  } else {
    sourceMeta.textContent = "";
    proxyBadge.hidden = true;
    cropOutput.textContent = "—";
  }

  for (const button of aspectButtons) {
    const active = hasMedia && isAspectActive(button);
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = controlsDisabled;
  }

  renderResizeFields(controlsDisabled);

  const out = media ? outputDimensions(state) : null;
  for (const button of presetButtons) {
    const presetHeight = Number(button.dataset.preset);
    const active = !!out && state.resize.explicit && out.height === presetHeight;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = controlsDisabled;
  }
  resizeReset.classList.toggle("active", hasMedia && !state.resize.explicit);
  resizeReset.disabled = controlsDisabled;

  aspectLock.classList.toggle("locked", state.resize.locked);
  aspectLock.setAttribute("aria-pressed", String(state.resize.locked));

  codecSelect.disabled = controlsDisabled;
  codecSelect.value = state.codec ?? "";

  const hasAudio = !!media?.hasAudio;
  audioToggle.disabled = controlsDisabled || !hasAudio;
  audioToggle.classList.toggle("off", !state.audio);
  audioToggle.setAttribute("aria-pressed", String(state.audio));
  audioLabel.textContent = !hasMedia
    ? strings.audioOn
    : !hasAudio
      ? strings.audioNone
      : state.audio
        ? strings.audioOn
        : strings.audioOff;

  cropReset.disabled = controlsDisabled || !cropApplied(state);

  const hint = hasMedia ? exportHint(state) : "copy";
  copyHint.textContent =
    hint === "reencode"
      ? strings.reencodeHint
      : hint === "precise"
        ? strings.preciseHint
        : strings.copyHint;
  preciseRow.hidden = !hasMedia || hint === "reencode";
  preciseCut.checked = state.preciseCut;
  preciseCut.disabled = controlsDisabled;

  exportBtn.disabled = controlsDisabled;
  playBtn.disabled = !hasMedia || state.busy || state.exporting;

  layoutStage();
  timeline?.render();
  cropController?.render();
  renderTransport();
}

// ---- Export -------------------------------------------------------------

function updateExportPanel(progress: ExportProgress): void {
  const percent = clamp(progress.percent, 0, 100);
  exportProgress.style.width = `${percent}%`;
  exportPercent.textContent = `${Math.floor(percent)}%`;
  exportDetail.textContent = stageText(statusStage(progress.stage));
}

function showExportPanel(): void {
  exportPanel.hidden = false;
  exportTitle.textContent = strings.exporting;
  exportDetail.textContent = stageText("probing");
  exportPercent.textContent = "0%";
  exportProgress.style.width = "0%";
  cancelExportBtn.disabled = false;
}

function hideExportPanel(): void {
  exportPanel.hidden = true;
  exportProgress.style.width = "0%";
}

async function handleExport(): Promise<void> {
  const media = state.media;
  if (!media || state.exporting || state.busy) return;

  let outputPath: string | null = null;
  try {
    const outputCodec = state.codec ?? (exportHint(state) === "copy" ? media.videoCodec : "h264");
    outputPath = await chooseOutputPath(media, outputCodec);
  } catch (error) {
    showToast(`${strings.errorSaveDialog} ${errorMessage(error)}`, "error");
    return;
  }
  if (!outputPath) return;
  if (isSameAsSource(outputPath)) {
    showToast(strings.errorSameFile, "error");
    return;
  }

  let request;
  try {
    request = buildExportRequest(state, outputPath);
  } catch (error) {
    showToast(`${strings.errorExport} ${errorMessage(error)}`, "error");
    return;
  }

  if (state.playing) video.pause();
  hideToast();
  state.exporting = true;
  render();
  showExportPanel();

  let failure: string | null = null;
  try {
    const result = await startExport(request);
    hideExportPanel();
    if (result.canceled) {
      showToast(strings.exportCanceled, "info");
    } else {
      showToast(`${strings.exportDone}: ${result.outputPath}`, "success");
    }
  } catch (error) {
    hideExportPanel();
    const raw = errorMessage(error);
    if (raw.includes("same_as_source")) {
      failure = strings.errorSameFile;
    } else if (raw.includes("av1_mov")) {
      failure = strings.av1MovError;
    } else if (raw.includes("invalid_trim")) {
      failure = strings.errorInvalidTrim;
    } else {
      failure = `${strings.exportFailed} ${raw}`;
    }
  } finally {
    state.exporting = false;
    cancelExportBtn.disabled = false;
    render();
  }

  if (failure) showToast(failure, "error");
}

function requestCancelExport(): void {
  if (!state.exporting) return;
  cancelExportBtn.disabled = true;
  exportDetail.textContent = strings.exportCancelHint;
  void cancelExport().catch((error: unknown) => {
    showToast(`${strings.errorExport} ${errorMessage(error)}`, "error");
  });
}

// ---- Event wiring -------------------------------------------------------

function setupControls(): void {
  playBtn.addEventListener("click", () => void togglePlay());
  dropZone.addEventListener("click", () => void pickFile());
  openBtn.addEventListener("click", () => void pickFile());
  toastClose.addEventListener("click", hideToast);

  video.addEventListener("click", () => void togglePlay());
  previewStage.addEventListener("click", (event) => {
    if (event.target === previewStage) void togglePlay();
  });

  for (const button of aspectButtons) {
    button.addEventListener("click", () => {
      if (!state.media || state.busy || state.exporting) return;
      applyAspectPreset(state, ratioForButton(button));
      render();
    });
  }

  cropReset.addEventListener("click", () => {
    if (!state.media || state.busy || state.exporting) return;
    resetCrop(state);
    render();
  });

  for (const button of presetButtons) {
    button.addEventListener("click", () => {
      if (!state.media || state.busy || state.exporting) return;
      applyResolutionPreset(state, Number(button.dataset.preset));
      render();
    });
  }
  resizeReset.addEventListener("click", () => {
    if (!state.media || state.busy || state.exporting) return;
    resetResize(state);
    render();
  });

  outWidth.addEventListener("input", () => {
    if (!state.media || state.busy || state.exporting) return;
    setOutputWidth(state, outWidth.valueAsNumber);
    render();
  });
  outHeight.addEventListener("input", () => {
    if (!state.media || state.busy || state.exporting) return;
    setOutputHeight(state, outHeight.valueAsNumber);
    render();
  });
  const normalizeActiveField = () => {
    if (!state.media || state.exporting) return;
    const out = outputDimensions(state);
    if (!out) return;
    if (document.activeElement === outWidth) outWidth.value = String(out.width);
    if (document.activeElement === outHeight) outHeight.value = String(out.height);
    render();
  };
  outWidth.addEventListener("change", normalizeActiveField);
  outHeight.addEventListener("change", normalizeActiveField);

  aspectLock.addEventListener("click", () => {
    if (!state.media || state.busy || state.exporting) return;
    state.resize.locked = !state.resize.locked;
    render();
  });

  codecSelect.addEventListener("change", () => {
    const codec = codecSelect.value;
    state.codec = codec === "h264" || codec === "hevc" || codec === "av1" ? codec : null;
    render();
  });

  audioToggle.addEventListener("click", () => {
    if (!state.media || !state.media.hasAudio || state.busy || state.exporting) return;
    state.audio = !state.audio;
    video.muted = !state.audio;
    render();
  });

  preciseCut.addEventListener("change", () => {
    if (!state.media || state.exporting) return;
    state.preciseCut = preciseCut.checked;
    render();
  });

  exportBtn.addEventListener("click", () => void handleExport());
  cancelExportBtn.addEventListener("click", requestCancelExport);
}

function setupPlaybackEvents(): void {
  video.addEventListener("play", () => {
    state.playing = true;
    startLoop();
    renderTransport();
  });
  video.addEventListener("pause", () => {
    state.playing = false;
    stopLoop();
    renderTransport();
  });
  video.addEventListener("ended", () => {
    state.playing = false;
    stopLoop();
    renderTransport();
  });
  video.addEventListener("timeupdate", () => {
    if (!state.playing && video.paused) {
      state.currentTime = clamp(video.currentTime, 0, state.duration);
      renderTransport();
    }
  });
  video.addEventListener("seeked", () => {
    if (!state.playing && video.paused) {
      state.currentTime = clamp(video.currentTime, 0, state.duration);
      renderTransport();
    }
  });
  // A codec that reports metadata but fails to decode falls back to a proxy.
  video.addEventListener("error", () => {
    if (
      !state.media ||
      state.usingProxy ||
      state.busy ||
      state.exporting ||
      fallbackRunning ||
      !state.previewPath
    ) {
      return;
    }
    void fallbackToProxy();
  });
}

function setupShortcuts(): void {
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    if (isTypingTarget(event.target as HTMLElement | null)) return;
    const action = shortcutAction(event);
    if (!action) return;
    event.preventDefault();
    if (event.repeat) return;
    if (action === "toggle") void togglePlay();
    else if (action === "start") setStartAtPlayhead();
    else setEndAtPlayhead();
  });
}

async function setupDragDrop(): Promise<void> {
  try {
    await getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === "enter" || payload.type === "over") {
        if (!state.exporting && !state.busy) dragOverlay.hidden = false;
      } else if (payload.type === "leave") {
        dragOverlay.hidden = true;
      } else if (payload.type === "drop") {
        dragOverlay.hidden = true;
        if (state.exporting || state.busy) return;
        const path = payload.paths[0];
        if (path) void openVideo(path);
      }
    });
  } catch (error) {
    console.error("drag-drop unavailable", error);
  }
}

async function setupCloseHandler(): Promise<void> {
  const appWindow = getCurrentWindow();
  await appWindow.onCloseRequested(async (event) => {
    event.preventDefault();
    try {
      if (state.exporting) {
        try {
          await cancelExport();
        } catch {
          // continue closing
        }
      }
      detachVideo();
      try {
        await cleanupTemp();
      } catch {
        // Rust cleanup also runs on exit.
      }
    } finally {
      try {
        await appWindow.destroy();
      } catch {
        // Window already gone.
      }
    }
  });
}

async function init(): Promise<void> {
  applyStaticStrings();

  timeline = new Timeline({
    onSeek: (time) => applySeek(time),
    onTrim: (start, end) => {
      state.trim.start = start;
      state.trim.end = end;
      if (state.currentTime < start) applySeek(start);
      else if (state.currentTime > end) applySeek(end);
      render();
    },
  });

  cropController = new CropController(getContentBox, render);

  setupControls();
  setupPlaybackEvents();
  setupShortcuts();

  new ResizeObserver(() => {
    layoutStage();
    cropController?.render();
  }).observe(previewStage);

  try {
    await listenProgress((progress) => {
      if (!state.exporting) return;
      updateExportPanel(progress);
    });
  } catch (error) {
    console.error("progress listener unavailable", error);
  }

  await setupDragDrop();
  try {
    await setupCloseHandler();
  } catch (error) {
    console.error("close handler unavailable", error);
  }

  render();
}

void init();
