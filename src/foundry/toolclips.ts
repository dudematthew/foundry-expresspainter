import type { ToolName } from "../ui/state.svelte";
import { MODULE_ID } from "./constants";

/** What a tool can do, as [what, which keys], in the order a GM needs it. Both are names in lang/en.json. */
const HELP: Record<ToolName, ReadonlyArray<readonly [string, string]>> = {
  move: [
    ["select", "drag"], ["move", "dragInside"], ["copy", "altDrag"], ["turn", "handles"],
    ["layer", "ctrlDrag"], ["erase", "delete"], ["all", "ctrlA"], ["lasso", "again"], ["token", "dropActor"],
  ],
  brush: [["draw", "drag"], ["size", "shiftScroll"], ["straight", "shiftClick"], ["sample", "altClick"], ["cancel", "right"]],
  eraser: [["erase", "drag"], ["size", "shiftScroll"], ["straight", "shiftClick"], ["cancel", "right"]],
  line: [["draw", "drag"], ["angle", "alt"], ["free", "shift"], ["cancel", "right"]],
  rect: [["draw", "drag"], ["square", "alt"], ["free", "shift"], ["cancel", "right"]],
  ellipse: [["draw", "drag"], ["circle", "alt"], ["free", "shift"], ["cancel", "right"]],
  polygon: [["corner", "click"], ["close", "double"], ["back", "ctrlZ"], ["cancel", "right"]],
  free: [["draw", "drag"], ["cancel", "right"]],
  dungeon: [["dig", "drag"], ["fillIn", "altDrag"], ["roomOr", "again"], ["corridor", "shiftScroll"], ["cancel", "right"]],
  fill: [["fill", "click"]],
  text: [["write", "click"], ["change", "clickText"], ["keep", "enter"], ["newline", "shiftEnter"], ["throw", "escape"], ["size", "shiftScroll"]],
  door: [["put", "click"], ["wide", "drag"], ["free", "shift"]],
  travel: [["ground", "drag"], ["groundStep", "arrows"], ["turnGround", "shiftScroll"], ["alongToken", "clickToken"], ["free", "shift"], ["cancel", "right"]],
  stamp: [["place", "click"],  ["turnStamp", "shiftScroll"], ["free", "shift"], ["placeOr", "again"], ["scatter", "drag"]],
};

/** Foundry's own help: a short video with the controls below, when hovering a tool. Its core settings can turn it off. */
export function toolclip(tool: ToolName): object {
  // GMs can choose other keys.
  const [binding] = game.keybindings.get(MODULE_ID, tool) ?? [];
  const key = binding && !binding.modifiers?.length ? binding.key.replace(/^(Key|Digit)/, "") : "";
  return {
    src: `modules/${MODULE_ID}/toolclips/${tool}.webm`,
    heading: `EXPRESS_PAINTER.Tool.${tool}`,
    items: [
      ...HELP[tool].map(([what, keys]) => ({ heading: `EXPRESS_PAINTER.Help.${what}`, reference: `EXPRESS_PAINTER.Keys.${keys}` })),
      ...(key ? [{ heading: "EXPRESS_PAINTER.Help.shortcut", reference: key }] : []),
    ],
  };
}
