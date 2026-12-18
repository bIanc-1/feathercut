import {
  fitAspectRect,
  isFullFrameCrop,
  sourceCropRect,
  type NormRect,
  type Rect,
  type Size,
} from "./geometry";
import { evenRound } from "./format";

export interface MediaInfo {
  path: string;
  duration: number;
  displayWidth: number;
  displayHeight: number;
  rotation: number;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string | null;
  pixFmt: string | null;
}

interface TrimRange {
  start: number;
  end: number;
}

interface ResizeState {
  width: number;
  height: number;
  /** true once the user picked a preset or typed a dimension */
  explicit: boolean;
  locked: boolean;
}

export type VideoCodec = "h264" | "hevc" | "av1";

export interface AppState {
  media: MediaInfo | null;
  previewPath: string | null;
  usingProxy: boolean;
  duration: number;
  currentTime: number;
  playing: boolean;
  trim: TrimRange;
  crop: NormRect;
  aspect: number | null;
  resize: ResizeState;
  codec: VideoCodec | null;
  audio: boolean;
  preciseCut: boolean;
  busy: boolean;
  exporting: boolean;
}

export const MIN_TRIM = 0.1;

export const state: AppState = {
  media: null,
  previewPath: null,
  usingProxy: false,
  duration: 0,
  currentTime: 0,
  playing: false,
  trim: { start: 0, end: 0 },
  crop: { x: 0, y: 0, w: 1, h: 1 },
  aspect: null,
  resize: { width: 0, height: 0, explicit: false, locked: true },
  codec: null,
  audio: true,
  preciseCut: false,
  busy: false,
  exporting: false,
};

export function loadMediaIntoState(
  media: MediaInfo,
  previewPath: string,
  usingProxy: boolean,
): void {
  state.media = media;
  state.previewPath = previewPath;
  state.usingProxy = usingProxy;
  state.duration = media.duration;
  state.currentTime = 0;
  state.playing = false;
  state.trim = { start: 0, end: media.duration };
  state.crop = { x: 0, y: 0, w: 1, h: 1 };
  state.aspect = null;
  state.resize = {
    width: media.displayWidth - (media.displayWidth % 2),
    height: media.displayHeight - (media.displayHeight % 2),
    explicit: false,
    locked: true,
  };
  state.codec = null;
  state.audio = media.hasAudio;
  state.preciseCut = false;
  state.busy = false;
  state.exporting = false;
}

export function cropInSourcePixels(s: AppState): Rect | null {
  if (!s.media) return null;
  return sourceCropRect(s.crop, s.media.displayWidth, s.media.displayHeight);
}

function cropAspect(s: AppState): number {
  const crop = cropInSourcePixels(s);
  if (!crop || crop.height === 0) return 16 / 9;
  return crop.width / crop.height;
}

/** Final exported frame size, always even. */
export function outputDimensions(s: AppState): Size | null {
  const crop = cropInSourcePixels(s);
  if (!crop) return null;
  if (s.resize.explicit) {
    return { width: evenRound(s.resize.width), height: evenRound(s.resize.height) };
  }
  return { width: crop.width, height: crop.height };
}

/** Called after crop edits: the output follows the crop unless resized explicitly. */
function syncResizeWithCrop(s: AppState): void {
  const out = outputDimensions(s);
  if (!out) return;
  if (!s.resize.explicit) {
    s.resize.width = out.width;
    s.resize.height = out.height;
  }
}

export function setCrop(s: AppState, crop: NormRect): void {
  s.crop = crop;
  syncResizeWithCrop(s);
}

export function applyAspectPreset(s: AppState, ratio: number | null): void {
  if (!s.media) return;
  s.aspect = ratio;
  if (ratio === null) return;
  s.crop = fitAspectRect(s.media.displayWidth, s.media.displayHeight, ratio);
  syncResizeWithCrop(s);
}

/** Drops the aspect preset and returns the crop to the full frame. */
export function resetCrop(s: AppState): void {
  s.aspect = null;
  s.crop = { x: 0, y: 0, w: 1, h: 1 };
  syncResizeWithCrop(s);
}

export function setOutputWidth(s: AppState, raw: number): void {
  if (!s.media) return;
  const width = Math.min(16384, evenRound(Number.isFinite(raw) ? raw : 0));
  if (s.resize.locked) {
    const ratio = s.resize.height > 0 ? s.resize.width / s.resize.height : cropAspect(s);
    const height = Math.min(16384, evenRound(width / ratio));
    s.resize.width = width;
    s.resize.height = height;
  } else {
    s.resize.width = width;
  }
  s.resize.explicit = true;
}

export function setOutputHeight(s: AppState, raw: number): void {
  if (!s.media) return;
  const height = Math.min(16384, evenRound(Number.isFinite(raw) ? raw : 0));
  if (s.resize.locked) {
    const ratio = s.resize.height > 0 ? s.resize.width / s.resize.height : cropAspect(s);
    const width = Math.min(16384, evenRound(height * ratio));
    s.resize.width = width;
    s.resize.height = height;
  } else {
    s.resize.height = height;
  }
  s.resize.explicit = true;
}

export function applyResolutionPreset(s: AppState, height: number): void {
  if (!s.media) return;
  const ratio = cropAspect(s);
  s.resize.height = height;
  s.resize.width = Math.min(16384, evenRound(height * ratio));
  s.resize.explicit = true;
}

export function resetResize(s: AppState): void {
  s.resize.explicit = false;
  syncResizeWithCrop(s);
}

export function cropApplied(s: AppState): boolean {
  if (!s.media) return false;
  return !isFullFrameCrop(s.crop, s.media.displayWidth, s.media.displayHeight);
}

export function resizeApplied(s: AppState): boolean {
  if (!s.media) return false;
  const crop = cropInSourcePixels(s);
  const out = outputDimensions(s);
  if (!crop || !out) return false;
  return out.width !== crop.width || out.height !== crop.height;
}

type ExportHint = "copy" | "precise" | "reencode";

/** Explains how the next export will be produced. */
export function exportHint(s: AppState): ExportHint {
  if (s.codec && s.codec !== s.media?.videoCodec) return "reencode";
  if (cropApplied(s) || resizeApplied(s)) return "reencode";
  if (s.preciseCut) return "precise";
  return "copy";
}
