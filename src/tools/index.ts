import type { ToolName } from "../ui/state.svelte";
import { FreehandTool } from "./freehand";
import { MoveTool } from "./move";
import { DragShapeTool, FreeShapeTool, PolygonTool } from "./shapes";
import type { Easel, Tool } from "./tool";

interface ToolEntry {
  icon: string;
  /** Default shortcut, active only while painting. */
  key: string;
  create(easel: Easel): Tool;
}

/** Every tool, in toolbar order. Add an entry (and its two texts in lang/en.json) and it shows up everywhere. */
export const TOOLS: Record<ToolName, ToolEntry> = {
  move: { icon: "fa-solid fa-arrows-up-down-left-right", key: "KeyV", create: (easel) => new MoveTool(easel) },
  brush: { icon: "fa-solid fa-paintbrush", key: "KeyB", create: (easel) => new FreehandTool(easel, false) },
  eraser: { icon: "fa-solid fa-eraser", key: "KeyE", create: (easel) => new FreehandTool(easel, true) },
  line: { icon: "fa-solid fa-slash", key: "KeyL", create: (easel) => new DragShapeTool(easel, "line") },
  rect: { icon: "fa-solid fa-square", key: "KeyR", create: (easel) => new DragShapeTool(easel, "rect") },
  ellipse: { icon: "fa-solid fa-circle", key: "KeyO", create: (easel) => new DragShapeTool(easel, "ellipse") },
  polygon: { icon: "fa-solid fa-draw-polygon", key: "KeyP", create: (easel) => new PolygonTool(easel) },
  free: { icon: "fa-solid fa-lasso", key: "KeyF", create: (easel) => new FreeShapeTool(easel) },
};

export const isToolName = (name: string | undefined): name is ToolName => !!name && name in TOOLS;
