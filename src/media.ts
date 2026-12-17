import { fileExtension } from "./format";
import type { MediaInfo } from "./state";

export const SUPPORTED_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "avi"] as const;

export function isSupportedVideoPath(path: string): boolean {
  return (SUPPORTED_EXTENSIONS as readonly string[]).includes(fileExtension(path));
}

/**
 * WebView2 (Chromium) can directly play H.264/VP8/VP9/AV1 in MP4/MOV/WebM
 * with common audio codecs. Everything else, and any rotated video (so the
 * preview is normalized to display orientation), gets a temporary proxy.
 */
export function needsProxy(media: MediaInfo): boolean {
  if (media.rotation % 180 !== 0) return true;

  const ext = fileExtension(media.path);
  if (!["mp4", "m4v", "mov", "webm"].includes(ext)) return true;

  const video = media.videoCodec.toLowerCase();
  if (!["h264", "vp8", "vp9", "av1"].includes(video)) return true;

  const pixFmt = (media.pixFmt ?? "").toLowerCase();
  if (pixFmt && !["yuv420p", "yuvj420p"].includes(pixFmt)) return true;

  if (media.hasAudio) {
    const audio = (media.audioCodec ?? "").toLowerCase();
    if (!["aac", "mp3", "opus", "vorbis"].includes(audio)) return true;
  }

  return false;
}
