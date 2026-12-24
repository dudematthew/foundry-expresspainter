import type { Point } from "../core/types";
import type { ToolEvent } from "../tools/tool";

export interface PointerTarget {
  down(event: ToolEvent): void;
  drag(event: ToolEvent): void;
  hover(event: ToolEvent): void;
  up(event: ToolEvent): void;
  cancel(): void;
  leave(): void;
  resize(direction: number): void;
}

/** Foundry's buttons are 8 pixels apart. */
const GAP = 9;
const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

/**
 * Left-button input for painting, straight from the browser.
 *
 * Foundry's own mouse handling ignores the first 10 pixels of a drag, reports at most 60 positions a second,
 * drops pen pressure, and turns a held button into a ping. All fine for moving tokens, and all bad for drawing.
 * So while painting, the left button bypasses it. Panning, zooming, tooltips and everything else stay as they are.
 */
export class PointerInput {
  #abort: AbortController | null = null;
  #pointer: number | null = null;

  constructor(
    private readonly target: PointerTarget,
    private readonly origin: () => PIXI.IPointData,
  ) {}

  start(): void {
    if (this.#abort) return;
    this.#abort = new AbortController();
    // Capturing on window puts us ahead of both PIXI and Foundry.
    const options = { capture: true, signal: this.#abort.signal };
    window.addEventListener("pointerdown", this.#onDown, options);
    window.addEventListener("pointermove", this.#onMove, options);
    window.addEventListener("pointerup", this.#onUp, options);
    window.addEventListener("pointercancel", this.#onCancel, options);
    window.addEventListener("wheel", this.#onWheel, { ...options, passive: false });
  }

  stop(): void {
    this.#abort?.abort();
    this.#abort = null;
    this.#pointer = null;
  }

  #onDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !canvas.ready || !this.#onFreeCanvas(event) || this.#pointer !== null) return;
    event.stopPropagation();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.#pointer = event.pointerId;
    canvas.app!.view.setPointerCapture?.(event.pointerId);
    this.target.down(this.#read(event));
  };

  #onMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.#pointer) {
      if (this.#pointer !== null || !canvas.ready) return;
      if (this.#onFreeCanvas(event)) this.target.hover(this.#read(event));
      else this.target.leave();
      return;
    }
    // Pressing the right button in mid-stroke means "never mind".
    if (event.buttons & 2) return this.#onCancel(event);
    this.target.drag(this.#read(event));
  };

  #onUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.#pointer || event.button !== 0) return;
    event.stopPropagation();
    this.#pointer = null;
    this.target.up(this.#read(event));
  };

  #onCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.#pointer) return;
    this.#pointer = null;
    this.target.cancel();
  };

  #onWheel = (event: WheelEvent): void => {
    if (!event.shiftKey || event.ctrlKey || !this.#onCanvas(event)) return;
    event.preventDefault();
    event.stopPropagation();
    // Some browsers turn Shift+wheel into sideways scrolling.
    const delta = event.deltaY || event.deltaX;
    if (delta) this.target.resize(delta < 0 ? 1 : -1);
  };

  #onCanvas(event: MouseEvent): boolean {
    return event.target === canvas.app!.view;
  }

  /** On the map, and not in one of the gaps between Foundry's buttons, which let clicks through. */
  #onFreeCanvas(event: MouseEvent): boolean {
    if (!this.#onCanvas(event)) return false;
    return !AROUND.some(([x, y]) => {
      const near = document.elementFromPoint(event.clientX + x * GAP, event.clientY + y * GAP);
      return !!near && near !== canvas.app!.view && !!near.closest("#interface");
    });
  }

  #read(event: PointerEvent): ToolEvent {
    const origin = this.origin();
    const pressure = event.pointerType === "pen";
    const toPoint = (e: PointerEvent): Point => {
      const { x, y } = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY });
      return { x: x - origin.x, y: y - origin.y, ...(pressure && { p: e.pressure }) };
    };
    const coalesced = event.type === "pointermove" ? (event.getCoalescedEvents?.() ?? []) : [];
    return {
      points: (coalesced.length ? coalesced : [event]).map(toPoint),
      shift: event.shiftKey,
      alt: event.altKey,
      ctrl: event.ctrlKey || event.metaKey,
      time: event.timeStamp,
    };
  }
}
