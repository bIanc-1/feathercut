import { byId } from "./dom";
import {
  clampNormRect,
  moveRect,
  normToPixels,
  pixelsToNorm,
  resizeRect,
  type Handle,
  type Rect,
} from "./geometry";
import { cropInSourcePixels, setCrop, state } from "./state";
import { strings } from "./strings";

const HANDLES: ReadonlySet<string> = new Set(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);

export class CropController {
  private readonly layer = byId<HTMLDivElement>("crop-layer");
  private readonly box = byId<HTMLDivElement>("crop-box");
  private readonly sizeLabel = byId<HTMLSpanElement>("crop-size");

  constructor(
    private readonly getContentBox: () => Rect | null,
    private readonly onChange: () => void,
  ) {
    this.box.addEventListener("pointerdown", (event) => this.startDrag(event));
    this.sizeLabel.setAttribute("aria-hidden", "true");
  }

  render(): void {
    const content = state.media && !state.busy ? this.getContentBox() : null;
    if (!content || !state.media) {
      this.layer.hidden = true;
      return;
    }

    this.layer.hidden = false;
    this.layer.style.left = `${content.x}px`;
    this.layer.style.top = `${content.y}px`;
    this.layer.style.width = `${content.width}px`;
    this.layer.style.height = `${content.height}px`;

    this.box.style.left = `${state.crop.x * 100}%`;
    this.box.style.top = `${state.crop.y * 100}%`;
    this.box.style.width = `${state.crop.w * 100}%`;
    this.box.style.height = `${state.crop.h * 100}%`;

    const crop = cropInSourcePixels(state);
    this.sizeLabel.textContent = crop ? strings.outputSize(crop.width, crop.height) : "";
  }

  private startDrag(event: PointerEvent): void {
    if (!state.media || state.busy || state.exporting || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const target = event.target as HTMLElement | null;
    const handleElement = target?.closest<HTMLElement>(".crop-handle") ?? null;
    const handleName = handleElement?.dataset.handle ?? "";
    const mode: Handle | "move" = HANDLES.has(handleName) ? (handleName as Handle) : "move";
    const videoSize = { width: state.media.displayWidth, height: state.media.displayHeight };

    const layerRect = this.layer.getBoundingClientRect();
    if (layerRect.width <= 0 || layerRect.height <= 0) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const startRect = normToPixels(state.crop, videoSize);
    const scaleX = videoSize.width / layerRect.width;
    const scaleY = videoSize.height / layerRect.height;
    const minSize = Math.max(4, Math.min(scaleX, scaleY) * 12);
    const pointerId = event.pointerId;

    this.box.setPointerCapture(pointerId);
    this.box.classList.add("dragging");

    const move = (moveEvent: PointerEvent) => {
      if (!state.media) return;
      const dx = (moveEvent.clientX - startX) * scaleX;
      const dy = (moveEvent.clientY - startY) * scaleY;
      const nextPixels =
        mode === "move"
          ? moveRect(startRect, dx, dy, videoSize)
          : resizeRect(mode, startRect, dx, dy, videoSize, state.aspect, minSize);
      setCrop(state, clampNormRect(pixelsToNorm(nextPixels, videoSize)));
      this.onChange();
    };

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.box.classList.remove("dragging");
      this.box.removeEventListener("pointermove", move);
      this.box.removeEventListener("pointerup", finish);
      this.box.removeEventListener("pointercancel", finish);
      this.box.removeEventListener("lostpointercapture", finish);
      if (this.box.hasPointerCapture(pointerId)) this.box.releasePointerCapture(pointerId);
    };

    this.box.addEventListener("pointermove", move);
    this.box.addEventListener("pointerup", finish);
    this.box.addEventListener("pointercancel", finish);
    this.box.addEventListener("lostpointercapture", finish);
  }
}
