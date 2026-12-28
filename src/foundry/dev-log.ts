import { note, summary, timings } from "../core/timing";
import type { Op } from "../core/types";
import { MODULE_ID } from "./constants";

/**
 * What a development build remembers about speed and errors, to be copied and passed on. Release builds don't have it.
 * Only what helps to find a problem is in it: no names of scenes, worlds, users or pictures.
 */

interface Stroke {
  at: string;
  tool: string;
  look: Record<string, unknown>;
  /** From pressing the button until all is settled again. */
  ms: number;
  /** `frame` is the time from one picture to the next, `render` is PIXI's part of that, and the rest is ours. */
  took: Record<string, ReturnType<typeof summary>>;
  /** Whose code held up the browser for longer than 50 ms, as far as it says. */
  blocked?: string[];
}

const MOST = 60;
/** Slower than this feels like lag. */
const SLOW = 50;
const strokes: Stroke[] = [];
const errors: string[] = [];
let current: { tool: string; look: Record<string, unknown>; start: number; blocked: string[] } | null = null;
let last = 0;
let frame = 0;
let settling = 0;

const clock = (): string => new Date().toTimeString().slice(0, 8);
const short = (url: string): string => url.split("?")[0]!.split("/").slice(-3).join("/");

function keep<T>(list: T[], item: T): void {
  list.push(item);
  if (list.length > MOST) list.shift();
}

const ticking = (now: number): void => {
  if (last) note("frame", now - last);
  last = now;
  frame = requestAnimationFrame(ticking);
};

/** Paint that says no more than what kind it is. */
const kindOf = (paint: string | undefined): string | undefined => (paint && /^(#|mat:)/.test(paint) ? paint : paint?.split(":")[0]);

export const devLog = {
  start(): void {
    if (!__DEV__) return;
    const failed = (error: unknown): void => {
      const text = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
      if (text.includes(MODULE_ID)) keep(errors, `${clock()} ${text.slice(0, 1500)}`);
    };
    window.addEventListener("error", (event) => failed(event.error ?? event.message));
    window.addEventListener("unhandledrejection", (event) => failed(event.reason));
    // Foundry catches what goes wrong in hooks and on the canvas, and prints it.
    const print = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      print(...args);
      if (args.some((arg) => String(arg instanceof Error ? arg.stack : arg).includes(MODULE_ID))) {
        keep(errors, `${clock()} ${args.map((arg) => (arg instanceof Error ? (arg.stack ?? arg.message) : String(arg))).join(" ").slice(0, 1500)}`);
      }
    };
    interface Script { duration: number; sourceURL?: string; sourceFunctionName?: string; invoker?: string }
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { scripts?: Script[] }>) {
          if (!current) continue;
          const scripts = (entry.scripts ?? []).filter(({ duration }) => duration > 5)
            .map((s) => `${s.sourceFunctionName || s.invoker || "?"} in ${short(s.sourceURL ?? "?")} ${Math.round(s.duration)} ms`);
          keep(current.blocked, `${Math.round(entry.duration)} ms: ${scripts.join(", ") || "no script, so the browser or the graphics card"}`);
        }
      }).observe({ type: "long-animation-frame" });
    } catch {
      // Only newer versions of Chrome and Edge can tell.
    }
    console.info(`${MODULE_ID} | Development build. "Copy dev log" at the bottom of the panel copies speed and errors.`);
  },

  /** Measure how long PIXI takes to draw everything there is. */
  watch(renderer: PIXI.IRenderer): void {
    if (!__DEV__) return;
    let start = 0;
    const events = renderer as unknown as PIXI.utils.EventEmitter;
    events.on("prerender", () => (start = performance.now()));
    events.on("postrender", () => current && note("render", performance.now() - start));
  },

  /** The button was pressed. */
  begin(tool: string, look: Record<string, unknown>): void {
    if (!__DEV__) return;
    this.finish();
    timings.clear();
    current = { tool, look: { ...look, paint: kindOf(look.paint as string), fill: kindOf(look.fill as string) }, start: performance.now(), blocked: [] };
    last = 0;
    frame = requestAnimationFrame(ticking);
  },

  /** The button was let go. Saving and catching up belong to it too. */
  end(): void {
    if (!__DEV__ || !current) return;
    note("held", performance.now() - current.start);
    clearTimeout(settling);
    settling = window.setTimeout(() => this.finish(), 1200);
  },

  finish(): void {
    if (!__DEV__ || !current) return;
    cancelAnimationFrame(frame);
    clearTimeout(settling);
    const { tool, look, start, blocked } = current;
    current = null;
    const took = Object.fromEntries([...timings].map(([name, values]) => [name, summary(values)]));
    keep(strokes, { at: clock(), tool, look, ms: Math.round(performance.now() - start), took, ...(blocked.length && { blocked }) });
    const frames = took.frame;
    if (frames && frames.p95 > SLOW) {
      console.info(`${MODULE_ID} | Slow: ${tool}, half of the frames took over ${frames.p50} ms, the slowest ${frames.max} ms.`, strokes.at(-1));
    }
  },

  report(scene: Record<string, unknown>): string {
    if (!__DEV__) return "";
    this.finish();
    const gl = (canvas.app?.renderer as PIXI.Renderer | undefined)?.gl;
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    const setup = {
      module: game.modules.get(MODULE_ID)?.version, build: __BUILD__, foundry: game.version, system: game.system?.id,
      browser: navigator.userAgent, graphics: info && gl!.getParameter(info.UNMASKED_RENDERER_WEBGL),
      screen: `${window.innerWidth}x${window.innerHeight} at ${window.devicePixelRatio}`, fps: canvas.app?.ticker.maxFPS, mode: canvas.performance?.mode,
      modules: [...(game.modules as unknown as Map<string, { active: boolean }>)].filter(([, m]) => m.active).map(([id]) => id),
    };
    const line = (stroke: Stroke) => JSON.stringify(stroke);
    return ["```", "Express Painter dev log", JSON.stringify(setup), JSON.stringify(scene), "", `ERRORS (${errors.length})`, ...errors, "", `STROKES (${strokes.length})`, ...strokes.map(line), "```"].join("\n");
  },
};

/** How much there is to draw, for the report. */
export function weightOf(layers: ReadonlyArray<{ ops: readonly Op[]; chunks: number }>): Record<string, unknown> {
  return {
    layers: layers.map(({ ops, chunks }) => ({ ops: ops.length, cuts: ops.reduce((n, op) => n + (op.cuts?.length ?? 0), 0), kb: Math.round(JSON.stringify(ops).length / 1024), chunks })),
  };
}
