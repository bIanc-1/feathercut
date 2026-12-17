/**
 * Geometry helpers shared by the crop overlay and export planning.
 *
 * Crop rectangles are stored normalized (0..1) relative to the *displayed*
 * video frame: rotation is already applied and letterboxing is excluded.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  width: number;
  height: number;
}

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Letterboxed content rectangle for a video inside a container. */
export function fitContentRect(container: Size, video: Size): Rect {
  const cw = Math.max(1, container.width);
  const ch = Math.max(1, container.height);
  const vw = Math.max(1, video.width);
  const vh = Math.max(1, video.height);
  const scale = Math.min(cw / vw, ch / vh);
  const width = vw * scale;
  const height = vh * scale;
  return { x: (cw - width) / 2, y: (ch - height) / 2, width, height };
}

/** Convert a normalized crop to display-oriented source pixels. */
export function normToPixels(rect: NormRect, video: Size): Rect {
  return {
    x: rect.x * video.width,
    y: rect.y * video.height,
    width: rect.w * video.width,
    height: rect.h * video.height,
  };
}

export function pixelsToNorm(rect: Rect, video: Size): NormRect {
  return {
    x: rect.x / video.width,
    y: rect.y / video.height,
    w: rect.width / video.width,
    h: rect.height / video.height,
  };
}

export function clampNormRect(rect: NormRect): NormRect {
  const w = clamp(rect.w, 0, 1);
  const h = clamp(rect.h, 0, 1);
  return {
    x: clamp(rect.x, 0, 1 - w),
    y: clamp(rect.y, 0, 1 - h),
    w,
    h,
  };
}

/**
 * Final crop in display-oriented source pixels. Coordinates and dimensions
 * are aligned down to even numbers so yuv420p H.264 is always valid.
 */
export function sourceCropRect(norm: NormRect, videoWidth: number, videoHeight: number): Rect {
  const vw = Math.max(2, Math.floor(videoWidth));
  const vh = Math.max(2, Math.floor(videoHeight));
  const maxW = vw - (vw % 2);
  const maxH = vh - (vh % 2);

  let x = clamp(Math.round(norm.x * vw), 0, maxW - 2);
  let y = clamp(Math.round(norm.y * vh), 0, maxH - 2);
  x -= x % 2;
  y -= y % 2;

  const right = clamp(Math.round((norm.x + norm.w) * vw), x + 2, vw);
  const bottom = clamp(Math.round((norm.y + norm.h) * vh), y + 2, vh);

  let width = Math.max(2, Math.floor((right - x) / 2) * 2);
  let height = Math.max(2, Math.floor((bottom - y) / 2) * 2);
  width = Math.min(width, maxW - x);
  height = Math.min(height, maxH - y);

  return { x, y, width, height };
}

/** True when the crop covers the whole (even-aligned) frame. */
export function isFullFrameCrop(norm: NormRect, videoWidth: number, videoHeight: number): boolean {
  const crop = sourceCropRect(norm, videoWidth, videoHeight);
  const fullW = Math.max(2, Math.floor(videoWidth / 2) * 2);
  const fullH = Math.max(2, Math.floor(videoHeight / 2) * 2);
  return crop.x === 0 && crop.y === 0 && crop.width === fullW && crop.height === fullH;
}

/** Largest centered rectangle with the given width/height ratio. */
export function fitAspectRect(videoWidth: number, videoHeight: number, ratio: number): NormRect {
  const vw = Math.max(1, videoWidth);
  const vh = Math.max(1, videoHeight);
  let width = vw;
  let height = width / ratio;
  if (height > vh) {
    height = vh;
    width = height * ratio;
  }
  return {
    x: (vw - width) / 2 / vw,
    y: (vh - height) / 2 / vh,
    w: width / vw,
    h: height / vh,
  };
}

/** Move a pixel rectangle inside the video bounds. */
export function moveRect(start: Rect, dx: number, dy: number, bounds: Size): Rect {
  return {
    x: clamp(start.x + dx, 0, Math.max(0, bounds.width - start.width)),
    y: clamp(start.y + dy, 0, Math.max(0, bounds.height - start.height)),
    width: start.width,
    height: start.height,
  };
}

/**
 * Resize a pixel rectangle from any of its 8 handles.
 * When ratio is set, width/height is kept at that ratio and the opposite
 * edge/corner stays anchored.
 */
export function resizeRect(
  handle: Handle,
  start: Rect,
  dx: number,
  dy: number,
  bounds: Size,
  ratio: number | null,
  minSize = 16,
): Rect {
  const bw = bounds.width;
  const bh = bounds.height;
  const minW = Math.min(minSize, bw);
  const minH = Math.min(minSize, bh);
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");

  if (!ratio) {
    let left = start.x;
    let right = start.x + start.width;
    let top = start.y;
    let bottom = start.y + start.height;

    if (west) left = clamp(left + dx, 0, right - minW);
    if (east) right = clamp(right + dx, left + minW, bw);
    if (north) top = clamp(top + dy, 0, bottom - minH);
    if (south) bottom = clamp(bottom + dy, top + minH, bh);

    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  const r = ratio;
  const corners = (west || east) && (north || south);

  if (corners) {
    const anchorX = west ? start.x + start.width : start.x;
    const anchorY = north ? start.y + start.height : start.y;
    const availW = west ? anchorX : bw - anchorX;
    const availH = north ? anchorY : bh - anchorY;

    const pointerX = (west ? start.x : start.x + start.width) + dx;
    const pointerY = (north ? start.y : start.y + start.height) + dy;
    const rawW = clamp(west ? anchorX - pointerX : pointerX - anchorX, 4, Math.max(4, availW));
    const rawH = clamp(north ? anchorY - pointerY : pointerY - anchorY, 4, Math.max(4, availH));

    const fromHeight = clamp(rawH * r, 4, Math.max(4, availW));
    const fromWidth = rawW;
    let targetW =
      Math.abs(fromHeight - start.width) > Math.abs(fromWidth - start.width)
        ? fromHeight
        : fromWidth;

    targetW = clamp(targetW, 4, Math.max(4, availW));
    let targetH = targetW / r;
    if (targetH > availH) {
      targetH = availH;
      targetW = targetH * r;
    }
    if (targetH < 4) {
      targetH = 4;
      targetW = targetH * r;
    }

    return {
      x: west ? anchorX - targetW : anchorX,
      y: north ? anchorY - targetH : anchorY,
      width: targetW,
      height: targetH,
    };
  }

  if (north || south) {
    let targetH = clamp(start.height + (south ? dy : -dy), minH, bh);
    let targetW = targetH * r;
    if (targetW > bw) {
      targetW = bw;
      targetH = targetW / r;
    }
    const centerX = start.x + start.width / 2;
    const x = clamp(centerX - targetW / 2, 0, Math.max(0, bw - targetW));
    return {
      x,
      y: north ? start.y + start.height - targetH : start.y,
      width: targetW,
      height: targetH,
    };
  }

  // West / east handles: keep the vertical center stable.
  let targetW = clamp(start.width + (east ? dx : -dx), minW, bw);
  let targetH = targetW / r;
  if (targetH > bh) {
    targetH = bh;
    targetW = targetH * r;
  }
  const centerY = start.y + start.height / 2;
  const y = clamp(centerY - targetH / 2, 0, Math.max(0, bh - targetH));
  return {
    x: west ? start.x + start.width - targetW : start.x,
    y,
    width: targetW,
    height: targetH,
  };
}
