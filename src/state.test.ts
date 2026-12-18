import { describe, expect, it } from "vitest";
import {
  applyAspectPreset,
  applyResolutionPreset,
  cropApplied,
  cropInSourcePixels,
  exportHint,
  loadMediaIntoState,
  outputDimensions,
  resetCrop,
  resetResize,
  resizeApplied,
  setCrop,
  setOutputHeight,
  setOutputWidth,
  state,
  type MediaInfo,
} from "./state";

function load(overrides: Partial<MediaInfo> = {}): void {
  const media: MediaInfo = {
    path: "C:\\videos\\input.mp4",
    duration: 12.5,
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

describe("crop and output sizing", () => {
  it("starts at full frame with no crop or resize applied", () => {
    load();
    expect(outputDimensions(state)).toEqual({ width: 1920, height: 1080 });
    expect(cropApplied(state)).toBe(false);
    expect(resizeApplied(state)).toBe(false);
    expect(state.audio).toBe(true);
  });

  it("follows the crop with the output size until a resize is chosen", () => {
    load();
    setCrop(state, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    expect(cropInSourcePixels(state)).toEqual({ x: 480, y: 270, width: 960, height: 540 });
    expect(outputDimensions(state)).toEqual({ width: 960, height: 540 });
    expect(state.resize.width).toBe(960);
    expect(cropApplied(state)).toBe(true);
    expect(resizeApplied(state)).toBe(false);
  });

  it("keeps an explicit resize when the crop changes afterwards", () => {
    load();
    applyResolutionPreset(state, 720);
    expect(outputDimensions(state)).toEqual({ width: 1280, height: 720 });
    setCrop(state, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
    expect(outputDimensions(state)).toEqual({ width: 1280, height: 720 });
    expect(resizeApplied(state)).toBe(true);
  });

  it("applies 1080p, 720p and 480p presets relative to crop aspect", () => {
    load();
    applyAspectPreset(state, 9 / 16);
    applyResolutionPreset(state, 1080);
    expect(outputDimensions(state)).toEqual({ width: 608, height: 1080 });
    applyResolutionPreset(state, 720);
    expect(outputDimensions(state)).toEqual({ width: 406, height: 720 });
    applyResolutionPreset(state, 480);
    expect(outputDimensions(state)).toEqual({ width: 270, height: 480 });
  });

  it("locks width/height when editing a dimension", () => {
    load();
    state.resize.locked = true;
    setOutputWidth(state, 1280);
    expect(outputDimensions(state)).toEqual({ width: 1280, height: 720 });
    setOutputHeight(state, 1080);
    expect(outputDimensions(state)).toEqual({ width: 1920, height: 1080 });
  });

  it("allows independent dimensions when the aspect lock is off", () => {
    load();
    state.resize.locked = false;
    setOutputWidth(state, 1000);
    expect(outputDimensions(state)).toEqual({ width: 1000, height: 1080 });
    setOutputHeight(state, 500);
    expect(outputDimensions(state)).toEqual({ width: 1000, height: 500 });
  });

  it("resets back to the crop size", () => {
    load();
    setCrop(state, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
    applyResolutionPreset(state, 480);
    expect(resizeApplied(state)).toBe(true);
    resetResize(state);
    expect(outputDimensions(state)).toEqual({ width: 960, height: 540 });
    expect(resizeApplied(state)).toBe(false);
  });

  it("rounds typed dimensions to even values and clamps them", () => {
    load();
    state.resize.locked = false;
    setOutputWidth(state, 641);
    setOutputHeight(state, 361);
    expect(outputDimensions(state)).toEqual({ width: 642, height: 362 });
    setOutputWidth(state, 999999);
    expect(outputDimensions(state)?.width).toBe(16384);
  });

  it("uses display-oriented dimensions for rotated portrait sources", () => {
    load({
      rotation: 90,
      displayWidth: 1080,
      displayHeight: 1920,
    });
    expect(outputDimensions(state)).toEqual({ width: 1080, height: 1920 });
    applyResolutionPreset(state, 720);
    expect(outputDimensions(state)).toEqual({ width: 406, height: 720 });
    setCrop(state, { x: 0, y: 0.25, w: 1, h: 0.5 });
    expect(cropApplied(state)).toBe(true);
    expect(outputDimensions(state)).toEqual({ width: 406, height: 720 });
  });

  it("does not raise an error flag for aspect presets alone", () => {
    load();
    applyAspectPreset(state, 1);
    expect(state.aspect).toBe(1);
    expect(cropApplied(state)).toBe(true);
    applyAspectPreset(state, null);
    expect(state.aspect).toBeNull();
  });

  it("keeps audio off for silent sources", () => {
    load({ hasAudio: false, audioCodec: null });
    expect(state.audio).toBe(false);
  });

  it("resets the crop and aspect back to the full frame", () => {
    load();
    applyAspectPreset(state, 1);
    state.resize.explicit = true;
    state.resize.width = 500;
    state.resize.height = 500;
    expect(cropApplied(state)).toBe(true);
    resetCrop(state);
    expect(state.aspect).toBeNull();
    expect(state.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(cropApplied(state)).toBe(false);
    // An explicit resize survives a crop reset until the user resets it too.
    expect(outputDimensions(state)).toEqual({ width: 500, height: 500 });
    resetResize(state);
    expect(outputDimensions(state)).toEqual({ width: 1920, height: 1080 });
  });

  it("only forces encoding for a different codec and resets on load", () => {
    load();
    state.codec = "h264";
    expect(exportHint(state)).toBe("copy");
    state.codec = "hevc";
    expect(exportHint(state)).toBe("reencode");
    load();
    expect(state.codec).toBeNull();
  });

  it("explains which export mode will be used", () => {
    load();
    expect(exportHint(state)).toBe("copy");
    state.preciseCut = true;
    expect(exportHint(state)).toBe("precise");
    applyResolutionPreset(state, 720);
    expect(exportHint(state)).toBe("reencode");
    state.preciseCut = false;
    resetResize(state);
    expect(exportHint(state)).toBe("copy");
    setCrop(state, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
    expect(exportHint(state)).toBe("reencode");
    resetCrop(state);
    expect(exportHint(state)).toBe("copy");
  });
});
