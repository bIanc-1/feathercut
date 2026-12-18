import { describe, expect, it } from "vitest";
import {
  buildExportRequest,
  requestedOutputPath,
  stageText,
  statusStage,
} from "./exporter";
import { strings } from "./strings";
import {
  applyResolutionPreset,
  loadMediaIntoState,
  resetResize,
  setCrop,
  setOutputWidth,
  state,
  type MediaInfo,
} from "./state";

function load(overrides: Partial<MediaInfo> = {}): void {
  const media: MediaInfo = {
    path: "C:\\videos\\holiday.mkv",
    duration: 20,
    displayWidth: 1920,
    displayHeight: 1080,
    rotation: 0,
    hasAudio: true,
    videoCodec: "h264",
    audioCodec: "aac",
    pixFmt: "yuv420p",
    ...overrides,
  };
  loadMediaIntoState(media, media.path, false);
}

describe("buildExportRequest", () => {
  it("omits crop, resize and precise cut in fast copy mode", () => {
    load();
    state.trim = { start: 2.34567, end: 8.9 };
    const request = buildExportRequest(state, "C:\\videos\\holiday-feathercut.mp4");
    expect(request).toEqual({
      inputPath: "C:\\videos\\holiday.mkv",
      outputPath: "C:\\videos\\holiday-feathercut.mp4",
      start: 2.346,
      end: 8.9,
      crop: null,
      resize: null,
      codec: null,
      audio: true,
      preciseCut: false,
    });
  });

  it.each(["h264", "hevc", "av1"] as const)("passes the selected %s codec to the backend", (codec) => {
    load();
    state.codec = codec;
    expect(buildExportRequest(state, "out.mp4").codec).toBe(codec);
  });

  it("keeps precise cut only when no geometry change forces a re-encode", () => {
    load();
    state.preciseCut = true;
    expect(buildExportRequest(state, "C:\\out.mp4").preciseCut).toBe(true);

    applyResolutionPreset(state, 720);
    const resized = buildExportRequest(state, "C:\\out.mp4");
    expect(resized.preciseCut).toBe(false);
    expect(resized.resize).toEqual({ width: 1280, height: 720 });
    expect(resized.crop).toBeNull();
  });

  it("sends the display-frame crop mapped to source pixels", () => {
    load();
    setCrop(state, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    // Crop alone follows the output size: 960x540 is not a resize.
    let request = buildExportRequest(state, "C:\\out.mp4");
    expect(request.crop).toEqual({ x: 480, y: 270, width: 960, height: 540 });
    expect(request.resize).toBeNull();

    setOutputWidth(state, 640);
    request = buildExportRequest(state, "C:\\out.mp4");
    expect(request.crop).toEqual({ x: 480, y: 270, width: 960, height: 540 });
    expect(request.resize).toEqual({ width: 640, height: 360 });

    resetResize(state);
    expect(buildExportRequest(state, "C:\\out.mp4").resize).toBeNull();
  });

  it("maps crop coordinates for rotated portrait sources", () => {
    load({
      rotation: 90,
      displayWidth: 1080,
      displayHeight: 1920,
    });
    setCrop(state, { x: 0.5, y: 0, w: 0.5, h: 0.5 });
    const request = buildExportRequest(state, "C:\\out.mp4");
    // Right half of the 1080x1920 display frame: x=540, width=540, height=960.
    expect(request.crop).toEqual({ x: 540, y: 0, width: 540, height: 960 });
  });

  it("never asks for audio when the source has none or the toggle is off", () => {
    load();
    state.audio = false;
    expect(buildExportRequest(state, "C:\\out.mp4").audio).toBe(false);

    load({ hasAudio: false, audioCodec: null });
    state.audio = true;
    expect(buildExportRequest(state, "C:\\out.mp4").audio).toBe(false);
  });

  it("omits resize when the requested size equals the crop size", () => {
    load();
    setOutputWidth(state, 1920);
    expect(state.resize.explicit).toBe(true);
    // 1920x1080 matches the full frame, so it must stay on the copy path.
    expect(buildExportRequest(state, "C:\\out.mp4").resize).toBeNull();
  });
});

describe("requestedOutputPath", () => {
  it("keeps supported extensions and appends .mp4 otherwise", () => {
    expect(requestedOutputPath("C:\\v\\a.mp4")).toBe("C:\\v\\a.mp4");
    expect(requestedOutputPath("C:\\v\\a.MKV")).toBe("C:\\v\\a.MKV");
    expect(requestedOutputPath("C:\\v\\a.mov")).toBe("C:\\v\\a.mov");
    expect(requestedOutputPath("C:\\v\\a.webm")).toBe("C:\\v\\a.webm.mp4");
    expect(requestedOutputPath("C:\\v\\a")).toBe("C:\\v\\a.mp4");
    expect(requestedOutputPath("C:\\v\\a.avi")).toBe("C:\\v\\a.avi.mp4");
  });
});

describe("stage labels", () => {
  it("maps backend progress stages to UI text", () => {
    expect(stageText("probing")).toBe(strings.exportDetailProbe);
    expect(stageText("encoder")).toBe(strings.exportDetailEncoder);
    expect(stageText("encoding")).toBe(strings.exportDetailEncode);
    expect(stageText("copying")).toBe(strings.exportDetailCopy);
    expect(stageText("something-else")).toBe(strings.exportDetailProbe);
  });

  it("normalizes unknown status stages to probing", () => {
    expect(statusStage("encoder")).toBe("encoder");
    expect(statusStage("copying")).toBe("copying");
    expect(statusStage("weird")).toBe("probing");
  });
});
