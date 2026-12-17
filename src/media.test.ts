import { describe, expect, it } from "vitest";
import { isSupportedVideoPath, needsProxy } from "./media";
import type { MediaInfo } from "./state";

function media(overrides: Partial<MediaInfo> = {}): MediaInfo {
  return {
    path: "C:\\videos\\clip.mp4",
    duration: 10,
    displayWidth: 1920,
    displayHeight: 1080,
    rotation: 0,
    hasAudio: true,
    videoCodec: "h264",
    audioCodec: "aac",
    pixFmt: "yuv420p",
    ...overrides,
  };
}

describe("supported inputs", () => {
  it("accepts the documented formats case-insensitively", () => {
    for (const ext of ["mp4", "mov", "mkv", "webm", "avi", "MP4", "Mov"]) {
      expect(isSupportedVideoPath(`C:\\clip.${ext}`)).toBe(true);
    }
    expect(isSupportedVideoPath("C:\\clip.mov.mp4")).toBe(true);
  });

  it("rejects other files", () => {
    for (const name of ["image.png", "audio.mp3", "notes.txt", "clip", "clip.mp4.exe"]) {
      expect(isSupportedVideoPath(`C:\\${name}`)).toBe(false);
    }
  });
});

describe("preview proxy decisions", () => {
  it("plays a standard H.264/AAC MP4 directly", () => {
    expect(needsProxy(media())).toBe(false);
  });

  it("proxies HEVC and 10-bit footage", () => {
    expect(needsProxy(media({ videoCodec: "hevc" }))).toBe(true);
    expect(needsProxy(media({ pixFmt: "yuv420p10le" }))).toBe(true);
  });

  it("proxies MKV, AVI and WebM-with-unsupported-audio containers", () => {
    expect(needsProxy(media({ path: "C:\\clip.mkv" }))).toBe(true);
    expect(needsProxy(media({ path: "C:\\clip.avi" }))).toBe(true);
    expect(needsProxy(media({ path: "C:\\clip.webm" }))).toBe(false);
    expect(needsProxy(media({ path: "C:\\clip.mkv", videoCodec: "h264" }))).toBe(true);
  });

  it("proxies rotated videos to normalize display orientation", () => {
    expect(needsProxy(media({ rotation: 90 }))).toBe(true);
    expect(needsProxy(media({ rotation: 270 }))).toBe(true);
    expect(needsProxy(media({ rotation: 180 }))).toBe(false);
  });

  it("proxies unsupported audio codecs so the preview has sound", () => {
    expect(needsProxy(media({ audioCodec: "ac3" }))).toBe(true);
    expect(needsProxy(media({ hasAudio: false, audioCodec: null }))).toBe(false);
  });

  it("accepts WebM VP9/Opus directly", () => {
    expect(
      needsProxy(
        media({ path: "C:\\clip.webm", videoCodec: "vp9", audioCodec: "opus", pixFmt: "yuv420p" }),
      ),
    ).toBe(false);
  });
});
