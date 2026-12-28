import type { PaintLayer } from "./foundry/paint-layer";
import type { PaintDoc } from "./core/types";
import type { ToolOptions } from "./ui/state.svelte";

declare global {
  /** False in releases, see vite.config.ts. */
  const __DEV__: boolean;
  /** When it was built. */
  const __BUILD__: string;
  // Our code only runs after Foundry is ready, so `game`, `canvas` and `ui` are always there.
  interface AssumeHookRan {
    ready: never;
  }
  interface FlagConfig {
    Scene: { "express-painter"?: PaintDoc };
  }
  interface SettingConfig {
    "express-painter.resolution": string;
    "express-painter.stamps": ObjectConstructor;
    "express-painter.stampsCopied": BooleanConstructor;
    "express-painter.toolOptions": Partial<ToolOptions>;
  }
}

export type { PaintLayer };
