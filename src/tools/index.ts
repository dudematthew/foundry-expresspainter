import type { ToolName } from "../ui/state.svelte";
import { AreaTool } from "./area";
import { DoorTool } from "./door";
import { DungeonTool } from "./dungeon";
import { FillTool } from "./fill";
import { FreehandTool } from "./freehand";
import { MoveTool } from "./move";
import { DragShapeTool, FreeShapeTool, PolygonTool } from "./shapes";
import { ScatterTool } from "./scatter";
import { StampTool } from "./stamp";
import { TextTool } from "./text";
import { TravelTool } from "./travel";
import type { Easel, Tool } from "./tool";

interface ToolEntry {
  icon: string;
  /** Default shortcut, active only while painting. */
  key: string;
  create(easel: Easel): Tool;
}

/** What the first tool turns into while "Whole strokes" is ticked. */
/** Puts stamps down like a brush, in place of the usual Stamp tool. */
export const createScatterTool = (easel: Easel): Tool => new ScatterTool(easel);
export const createStrokeTool = (easel: Easel): Tool => new MoveTool(easel);

/** Every tool, in toolbar order. Add an entry (and its two texts in lang/en.json) and it shows up everywhere. */
export const TOOLS: Record<ToolName, ToolEntry> = {
  move: { icon: "fa-solid fa-object-group", key: "KeyV", create: (easel) => new AreaTool(easel) },
  brush: { icon: "fa-solid fa-paintbrush", key: "KeyB", create: (easel) => new FreehandTool(easel, false) },
  eraser: { icon: "fa-solid fa-eraser", key: "KeyE", create: (easel) => new FreehandTool(easel, true) },
  line: { icon: "fa-solid fa-slash", key: "KeyL", create: (easel) => new DragShapeTool(easel, "line") },
  rect: { icon: "fa-solid fa-square", key: "KeyR", create: (easel) => new DragShapeTool(easel, "rect") },
  ellipse: { icon: "fa-solid fa-circle", key: "KeyO", create: (easel) => new DragShapeTool(easel, "ellipse") },
  polygon: { icon: "fa-solid fa-draw-polygon", key: "KeyP", create: (easel) => new PolygonTool(easel) },
  free: { icon: "fa-solid fa-lasso", key: "KeyF", create: (easel) => new FreeShapeTool(easel) },
  dungeon: { icon: "fa-solid fa-dungeon", key: "KeyU", create: (easel) => new DungeonTool(easel) },
  fill: { icon: "fa-solid fa-fill-drip", key: "KeyK", create: (easel) => new FillTool(easel) },
  text: { icon: "fa-solid fa-font", key: "KeyX", create: (easel) => new TextTool(easel) },
  door: { icon: "fa-solid fa-door-open", key: "KeyG", create: (easel) => new DoorTool(easel) },
  stamp: { icon: "fa-solid fa-stamp", key: "KeyT", create: (easel) => new StampTool(easel) },
  travel: { icon: "fa-solid fa-road", key: "KeyH", create: (easel) => new TravelTool(easel) },
};

export const isToolName = (name: string | undefined): name is ToolName => !!name && name in TOOLS;
