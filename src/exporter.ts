import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { baseName, fileExtension, fileStem } from "./format";
import {
  cropApplied,
  cropInSourcePixels,
  outputDimensions,
  resizeApplied,
  state,
  type AppState,
  type MediaInfo,
  type VideoCodec,
} from "./state";
import { strings } from "./strings";

interface CropRequest {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ResizeRequest {
  width: number;
  height: number;
}

interface ExportRequest {
  inputPath: string;
  outputPath: string;
  start: number;
  end: number;
  crop: CropRequest | null;
  resize: ResizeRequest | null;
  codec: VideoCodec | null;
  audio: boolean;
  preciseCut: boolean;
}

export interface ExportProgress {
  percent: number;
  stage: "probing" | "encoder" | "encoding" | "copying" | string;
}

interface ExportResult {
  canceled: boolean;
  outputPath: string;
}

const STATUS_STAGES = ["probing", "encoder", "encoding", "copying"] as const;
const OUTPUT_EXTENSIONS = ["mp4", "mkv", "mov"] as const;

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function requestedOutputPath(path: string): string {
  const ext = fileExtension(path).toLowerCase();
  return (OUTPUT_EXTENSIONS as readonly string[]).includes(ext) ? path : `${path}.mp4`;
}

export async function chooseOutputPath(media: MediaInfo, codec: string): Promise<string | null> {
  const name = baseName(media.path);
  const dir = media.path.slice(0, Math.max(0, media.path.length - name.length));
  const defaultPath = `${dir}${fileStem(media.path)}${strings.defaultOutputSuffix}.mp4`;
  const selected = await save({
    title: strings.export,
    defaultPath,
    filters: [
      { name: strings.outputFilterMp4, extensions: ["mp4"] },
      { name: strings.outputFilterMkv, extensions: ["mkv"] },
      ...(codec === "av1" ? [] : [{ name: strings.outputFilterMov, extensions: ["mov"] }]),
    ],
  });
  if (!selected) return null;
  return requestedOutputPath(selected);
}

export function buildExportRequest(appState: AppState, outputPath: string): ExportRequest {
  if (!appState.media) throw new Error("no_media");
  const media = appState.media;
  const crop = cropInSourcePixels(appState);
  const output = outputDimensions(appState);
  if (!crop || !output) throw new Error("no_media");

  const cropRequest: CropRequest | null = cropApplied(appState)
    ? { x: crop.x, y: crop.y, width: crop.width, height: crop.height }
    : null;
  const resizeRequest: ResizeRequest | null = resizeApplied(appState)
    ? { width: output.width, height: output.height }
    : null;

  return {
    inputPath: media.path,
    outputPath,
    start: roundMs(appState.trim.start),
    end: roundMs(appState.trim.end),
    crop: cropRequest,
    resize: resizeRequest,
    codec: appState.codec,
    audio: appState.audio && media.hasAudio,
    preciseCut: cropRequest === null && resizeRequest === null ? appState.preciseCut : false,
  };
}

export function stageText(stage: string): string {
  switch (stage) {
    case "probing":
      return strings.exportDetailProbe;
    case "encoder":
      return strings.exportDetailEncoder;
    case "encoding":
      return strings.exportDetailEncode;
    case "copying":
      return strings.exportDetailCopy;
    default:
      return strings.exportDetailProbe;
  }
}

export function statusStage(stage: string): string {
  return (STATUS_STAGES as readonly string[]).includes(stage) ? stage : "probing";
}

export async function listenProgress(handler: (progress: ExportProgress) => void): Promise<UnlistenFn> {
  return listen<ExportProgress>("export-progress", (event) => {
    if (event.payload && typeof event.payload.percent === "number") {
      handler(event.payload);
    }
  });
}

export async function startExport(request: ExportRequest): Promise<ExportResult> {
  return invoke<ExportResult>("export_video", { request });
}

export async function cancelExport(): Promise<void> {
  await invoke("cancel_export");
}

export async function cleanupTemp(): Promise<void> {
  await invoke("cleanup_temp");
}

/** Guard used before sending a job; the Rust backend checks this again. */
export function isSameAsSource(outputPath: string): boolean {
  if (!state.media) return false;
  const normalize = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  return normalize(outputPath) === normalize(state.media.path);
}
