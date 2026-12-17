import { byId } from "./dom";
import { formatTime } from "./format";
import { MIN_TRIM, state } from "./state";
import { strings } from "./strings";

interface TimelineHandlers {
  onSeek(time: number): void;
  onTrim(start: number, end: number): void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class Timeline {
  private readonly root = byId<HTMLDivElement>("timeline");
  private readonly selection = byId<HTMLDivElement>("trim-selection");
  private readonly playhead = byId<HTMLDivElement>("playhead");
  private readonly handleStart = byId<HTMLDivElement>("handle-start");
  private readonly handleEnd = byId<HTMLDivElement>("handle-end");
  private readonly startLabel = byId<HTMLSpanElement>("trim-start-label");
  private readonly endLabel = byId<HTMLSpanElement>("trim-end-label");
  private readonly durationLabel = byId<HTMLSpanElement>("trim-duration-label");

  constructor(private readonly handlers: TimelineHandlers) {
    this.handleStart.addEventListener("pointerdown", (event) => this.startHandleDrag(event, "start"));
    this.handleEnd.addEventListener("pointerdown", (event) => this.startHandleDrag(event, "end"));
    this.root.addEventListener("pointerdown", (event) => this.startScrub(event));
  }

  private minTrim(): number {
    return Math.min(MIN_TRIM, Math.max(0.01, state.duration));
  }

  private timeFromClientX(clientX: number): number {
    const rect = this.root.getBoundingClientRect();
    if (rect.width <= 0 || state.duration <= 0) return 0;
    return clamp((clientX - rect.left) / rect.width, 0, 1) * state.duration;
  }

  private startHandleDrag(event: PointerEvent, which: "start" | "end"): void {
    if (!state.media || state.exporting) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = which === "start" ? this.handleStart : this.handleEnd;
    const pointerId = event.pointerId;
    handle.setPointerCapture(pointerId);
    handle.classList.add("dragging");

    const move = (moveEvent: PointerEvent) => {
      if (!state.media) return;
      const time = this.timeFromClientX(moveEvent.clientX);
      const minTrim = this.minTrim();
      if (which === "start") {
        const start = clamp(time, 0, Math.max(0, state.trim.end - minTrim));
        this.handlers.onTrim(start, state.trim.end);
      } else {
        const end = clamp(time, state.trim.start + minTrim, state.duration);
        this.handlers.onTrim(state.trim.start, Math.min(state.duration, end));
      }
    };

    const finish = () => {
      handle.classList.remove("dragging");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    };

    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  }

  private startScrub(event: PointerEvent): void {
    if (!state.media || state.exporting) return;
    event.preventDefault();
    const pointerId = event.pointerId;
    const target = this.root;
    target.setPointerCapture(pointerId);
    target.classList.add("scrubbing");

    const seek = (clientX: number) => {
      const time = this.timeFromClientX(clientX);
      const minTrim = this.minTrim();
      if (state.playing) {
        const inside = clamp(time, state.trim.start, Math.max(state.trim.start, state.trim.end - 0.001));
        this.handlers.onSeek(inside);
      } else {
        // Scrubbing outside the trim range is allowed; playback starts at trim.start.
        this.handlers.onSeek(clamp(time, 0, Math.max(0, state.duration - minTrim * 0.01)));
      }
    };

    seek(event.clientX);

    const move = (moveEvent: PointerEvent) => seek(moveEvent.clientX);
    const finish = () => {
      target.classList.remove("scrubbing");
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", finish);
      target.removeEventListener("pointercancel", finish);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    };

    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", finish);
    target.addEventListener("pointercancel", finish);
  }

  render(): void {
    const duration = Math.max(state.duration, 0.0001);
    const startPct = clamp(state.trim.start / duration, 0, 1) * 100;
    const endPct = clamp(state.trim.end / duration, 0, 1) * 100;
    const playPct = clamp(state.currentTime / duration, 0, 1) * 100;

    this.selection.style.left = `${startPct}%`;
    this.selection.style.width = `${Math.max(0, endPct - startPct)}%`;
    this.handleStart.style.left = `${startPct}%`;
    this.handleEnd.style.left = `${endPct}%`;
    this.playhead.style.left = `${playPct}%`;

    this.startLabel.textContent = strings.startLabel(formatTime(state.trim.start));
    this.endLabel.textContent = strings.endLabel(formatTime(state.trim.end));
    this.durationLabel.textContent = strings.durationLabel(formatTime(state.trim.end - state.trim.start));

    this.root.setAttribute("aria-valuemax", duration.toFixed(2));
    this.root.setAttribute("aria-valuenow", state.currentTime.toFixed(2));
    this.handleStart.setAttribute("aria-valuemin", "0");
    this.handleStart.setAttribute("aria-valuemax", (state.trim.end).toFixed(2));
    this.handleStart.setAttribute("aria-valuenow", state.trim.start.toFixed(2));
    this.handleStart.setAttribute("aria-valuetext", formatTime(state.trim.start));
    this.handleEnd.setAttribute("aria-valuemin", state.trim.start.toFixed(2));
    this.handleEnd.setAttribute("aria-valuemax", duration.toFixed(2));
    this.handleEnd.setAttribute("aria-valuenow", state.trim.end.toFixed(2));
    this.handleEnd.setAttribute("aria-valuetext", formatTime(state.trim.end));

    this.renderTransport();
  }

  renderTransport(): void {
    const duration = Math.max(state.duration, 0.0001);
    const playPct = clamp(state.currentTime / duration, 0, 1) * 100;
    this.playhead.style.left = `${playPct}%`;
    this.root.setAttribute("aria-valuenow", state.currentTime.toFixed(2));
  }
}
