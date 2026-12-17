import { describe, expect, it } from "vitest";
import {
  fitAspectRect,
  fitContentRect,
  isFullFrameCrop,
  moveRect,
  normToPixels,
  pixelsToNorm,
  resizeRect,
  sourceCropRect,
} from "./geometry";

describe("letterboxing", () => {
  it("centers a landscape video in a square stage", () => {
    const content = fitContentRect({ width: 1000, height: 1000 }, { width: 1920, height: 1080 });
    expect(content.width).toBeCloseTo(1000);
    expect(content.height).toBeCloseTo(562.5);
    expect(content.x).toBeCloseTo(0);
    expect(content.y).toBeCloseTo(218.75);
  });

  it("pillarboxes a portrait video in a wide stage", () => {
    const content = fitContentRect({ width: 1000, height: 500 }, { width: 1080, height: 1920 });
    expect(content.height).toBeCloseTo(500);
    expect(content.width).toBeCloseTo(281.25);
    expect(content.x).toBeCloseTo(359.375);
    expect(content.y).toBeCloseTo(0);
  });

  it("maps a normalized crop through the display frame to source pixels", () => {
    // Stage 1000x1000, video 1920x1080 -> content box y=218.75, h=562.5.
    const stage = { width: 1000, height: 1000 };
    const video = { width: 1920, height: 1080 };
    const content = fitContentRect(stage, video);
    // A 200x200 screen-space drag square centered on the stage.
    const screen = { x: 400, y: 400, width: 200, height: 200 };
    const normalized = {
      x: (screen.x - content.x) / content.width,
      y: (screen.y - content.y) / content.height,
      w: screen.width / content.width,
      h: screen.height / content.height,
    };
    const px = normToPixels(normalized, video);
    expect(px.x).toBeCloseTo((400 / 1000) * 1920);
    expect(px.y).toBeCloseTo(((400 - content.y) / content.height) * 1080);
    expect(px.width).toBeCloseTo((200 / 1000) * 1920);
    expect(px.height).toBeCloseTo((200 / content.height) * 1080);
    // Round trip.
    const back = pixelsToNorm(px, video);
    expect(back.x).toBeCloseTo(normalized.x);
    expect(back.h).toBeCloseTo(normalized.h);
  });
});

describe("source crop in pixels", () => {
  it("converts a centered half-size crop", () => {
    expect(sourceCropRect({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 1920, 1080)).toEqual({
      x: 480,
      y: 270,
      width: 960,
      height: 540,
    });
  });

  it("forces even coordinates and dimensions on odd inputs", () => {
    const crop = sourceCropRect({ x: 0.333, y: 0.111, w: 0.444, h: 0.5 }, 1919, 1079);
    expect(crop.x % 2).toBe(0);
    expect(crop.y % 2).toBe(0);
    expect(crop.width % 2).toBe(0);
    expect(crop.height % 2).toBe(0);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1918);
    expect(crop.y + crop.height).toBeLessThanOrEqual(1078);
  });

  it("treats a full frame as an even-aligned full crop", () => {
    expect(isFullFrameCrop({ x: 0, y: 0, w: 1, h: 1 }, 1920, 1080)).toBe(true);
    expect(isFullFrameCrop({ x: 0, y: 0, w: 1, h: 1 }, 1919, 1079)).toBe(true);
    expect(isFullFrameCrop({ x: 0.1, y: 0, w: 0.5, h: 1 }, 1920, 1080)).toBe(false);
  });

  it("never overflows the frame", () => {
    const crop = sourceCropRect({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 1920, 1080);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1920);
    expect(crop.y + crop.height).toBeLessThanOrEqual(1080);
    expect(crop.width).toBeGreaterThanOrEqual(2);
    expect(crop.height).toBeGreaterThanOrEqual(2);
  });
});

describe("crop overlay interactions", () => {
  const bounds = { width: 1000, height: 500 };
  const start = { x: 200, y: 100, width: 400, height: 300 };

  it("moves without leaving the video", () => {
    expect(moveRect(start, 10, -10, bounds)).toEqual({ x: 210, y: 90, width: 400, height: 300 });
    expect(moveRect(start, 5000, 5000, bounds)).toEqual({ x: 600, y: 200, width: 400, height: 300 });
    expect(moveRect(start, -5000, -5000, bounds)).toEqual({ x: 0, y: 0, width: 400, height: 300 });
  });

  it("resizes freely from opposite corners", () => {
    const nw = resizeRect("nw", start, -50, -20, bounds, null);
    expect(nw).toEqual({ x: 150, y: 80, width: 450, height: 320 });
    const se = resizeRect("se", start, 40, 30, bounds, null);
    expect(se).toEqual({ x: 200, y: 100, width: 440, height: 330 });
    const ne = resizeRect("ne", start, 40, -30, bounds, null);
    expect(ne).toEqual({ x: 200, y: 70, width: 440, height: 330 });
    const sw = resizeRect("sw", start, -40, 30, bounds, null);
    expect(sw).toEqual({ x: 160, y: 100, width: 440, height: 330 });
  });

  it("resizes freely from edges and clamps at the bounds", () => {
    expect(resizeRect("e", start, 5000, 0, bounds, null)).toEqual({ x: 200, y: 100, width: 800, height: 300 });
    expect(resizeRect("w", start, -5000, 0, bounds, null)).toEqual({ x: 0, y: 100, width: 600, height: 300 });
    expect(resizeRect("n", start, 0, -5000, bounds, null)).toEqual({ x: 200, y: 0, width: 400, height: 400 });
    expect(resizeRect("s", start, 0, 5000, bounds, null)).toEqual({ x: 200, y: 100, width: 400, height: 400 });
  });

  it("keeps the aspect ratio and opposite anchor for every handle", () => {
    const ratio = 16 / 9;
    const rect = { x: 100, y: 100, width: 320, height: 180 };
    const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;

    for (const handle of handles) {
      const out = resizeRect(handle, rect, 60, 40, bounds, ratio);
      expect(out.x).toBeGreaterThanOrEqual(-0.001);
      expect(out.y).toBeGreaterThanOrEqual(-0.001);
      expect(out.x + out.width).toBeLessThanOrEqual(bounds.width + 0.001);
      expect(out.y + out.height).toBeLessThanOrEqual(bounds.height + 0.001);
      expect(out.width / out.height).toBeCloseTo(ratio, 5);
    }

    const se = resizeRect("se", rect, 160, 90, bounds, ratio);
    expect(se.x).toBeCloseTo(100);
    expect(se.y).toBeCloseTo(100);
    expect(se.width).toBeCloseTo(480);
    expect(se.height).toBeCloseTo(270);

    const nw = resizeRect("nw", rect, -40, -22.5, bounds, ratio);
    expect(nw.x + nw.width).toBeCloseTo(420);
    expect(nw.y + nw.height).toBeCloseTo(280);
    expect(nw.width / nw.height).toBeCloseTo(ratio, 5);

    const e = resizeRect("e", rect, 64, 0, bounds, ratio);
    expect(e.x).toBeCloseTo(100);
    expect(e.width / e.height).toBeCloseTo(ratio, 5);
    expect(e.y + e.height / 2).toBeCloseTo(190);

    const n = resizeRect("n", rect, 0, -36, bounds, ratio);
    expect(n.y + n.height).toBeCloseTo(280);
    expect(n.width / n.height).toBeCloseTo(ratio, 5);
    expect(n.x + n.width / 2).toBeCloseTo(260);

    const clamped = resizeRect("se", rect, 5000, 5000, bounds, ratio);
    // Anchored at (100, 100), the 16:9 rectangle hits the bottom edge first:
    // height 400, width 711.11.
    expect(clamped.x).toBeCloseTo(100);
    expect(clamped.y).toBeCloseTo(100);
    expect(clamped.height).toBeCloseTo(bounds.height - 100, 5);
    expect(clamped.x + clamped.width).toBeLessThanOrEqual(bounds.width + 0.001);
    expect(clamped.width / clamped.height).toBeCloseTo(ratio, 5);
  });
});

describe("aspect presets", () => {
  it("fits 16:9 and 9:16 inside a landscape frame", () => {
    const wide = fitAspectRect(1920, 1080, 16 / 9);
    expect(wide).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    const tall = fitAspectRect(1920, 1080, 9 / 16);
    const tallWidth = 1080 * (9 / 16);
    expect(tall.h).toBeCloseTo(1);
    expect(tall.w).toBeCloseTo(tallWidth / 1920);
    expect(tall.x).toBeCloseTo((1 - tallWidth / 1920) / 2);
    expect(tall.y).toBeCloseTo(0);
    const square = fitAspectRect(1920, 1080, 1);
    expect(square.h).toBeCloseTo(1);
    expect(square.w).toBeCloseTo(1080 / 1920);
  });

  it("fits 16:9 inside a portrait frame", () => {
    const r = fitAspectRect(1080, 1920, 16 / 9);
    expect(r.w).toBeCloseTo(1);
    expect(r.h).toBeCloseTo(1080 / 16 * 9 / 1920);
    expect(r.y).toBeCloseTo((1 - r.h) / 2);
  });
});
