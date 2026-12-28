import { TOOLS } from "../tools";
import { options, rememberOptions, scattering, view, type ToolName, type ToolOptions } from "../ui/state.svelte";
import { LAYER_NAME, MODULE_ID } from "./constants";
import { PaintLayer } from "./paint-layer";
import { stamps } from "./stamps";

const key = (name: string) => `EXPRESS_PAINTER.${name}`;

export function registerSettings(): void {
  game.settings.register(MODULE_ID, "resolution", {
    name: key("Setting.Resolution.Name"),
    hint: key("Setting.Resolution.Hint"),
    scope: "client",
    config: true,
    type: String,
    default: "0",
    choices: { "0": key("Setting.Resolution.Auto"), "0.5": "0.5×", "1": "1×", "1.5": "1.5×", "2": "2×" },
    onChange: () => void canvas.draw(),
  });
  stamps.register();
  game.settings.register(MODULE_ID, "toolOptions", { scope: "client", config: false, type: Object, default: {} });
}

export function restoreOptions(): void {
  const save = (value: ToolOptions) => void game.settings.set(MODULE_ID, "toolOptions", value);
  rememberOptions(game.settings.get(MODULE_ID, "toolOptions") ?? {}, save);
}

/**
 * Shortcuts that only work while painting. They come before Foundry's own, and step aside when another
 * layer is active, so E still zooms and R still rolls a ruler everywhere else.
 */
export function registerKeybindings(): void {
  const { CONTROL, SHIFT } = foundry.helpers.interaction.KeyboardManager.MODIFIER_KEYS;
  const register = (
    name: string,
    editable: foundry.helpers.interaction.ClientKeybindings.KeybindingActionBinding[],
    /** Return false to let Foundry have the key after all. */
    action: (layer: PaintLayer, context: { isShift: boolean }) => boolean | void,
    extra: object = {},
  ) =>
    game.keybindings.register(MODULE_ID, name, {
      name: key(`Key.${name}`),
      editable,
      restricted: true,
      precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
      onDown: (context: { isShift: boolean }) => {
        const layer = PaintLayer.current;
        return !!layer?.active && action(layer, context) !== false;
      },
      ...extra,
    });

  for (const tool of Object.keys(TOOLS) as ToolName[]) {
    register(
      tool,
      [{ key: TOOLS[tool].key }],
      ({ painter }) => {
        // Pressing V again switches between box and lasso.
        if (tool === "move" && view.tool === "move") options.select = options.select === "box" ? "lasso" : "box";
        // And U again between corridors and rooms.
        else if (tool === "dungeon" && view.tool === "dungeon") options.dungeon = options.dungeon === "corridor" ? "room" : "corridor";
        // And T again between placing stamps and scattering them.
        else if (tool === "stamp" && view.tool === "stamp") painter.setStamping(scattering() ? "place" : "scatter");
        else void ui.controls.activate({ control: LAYER_NAME, tool });
      },
      { name: key(`Tool.${tool}`) },
    );
  }
  register("smaller", [{ key: "BracketLeft" }], ({ painter }) => painter.resize(-1), { repeat: true });
  register("larger", [{ key: "BracketRight" }], ({ painter }) => painter.resize(1), { repeat: true });
  register(
    "redo",
    [{ key: "KeyZ", modifiers: [CONTROL, SHIFT] }, { key: "KeyY", modifiers: [CONTROL] }],
    ({ painter }) => painter.redo(),
  );
  register("finish", [{ key: "Enter" }], ({ painter }) => (painter.busy ? painter.finish() : false));
  register("cancel", [{ key: "Escape" }], ({ painter }) => painter.escape());
  register("duplicate", [{ key: "KeyD", modifiers: [CONTROL] }], ({ painter }) => painter.duplicate());
  register("whole", [{ key: "KeyV", modifiers: [SHIFT] }], ({ painter }) => {
    painter.setWhole(!options.whole);
    if (view.tool !== "move") void ui.controls.activate({ control: LAYER_NAME, tool: "move" });
  });
  register("stencil", [{ key: "KeyQ" }], ({ painter }) => painter.toggleStencil());
  register("walls", [{ key: "KeyW", modifiers: [SHIFT] }], ({ painter }) => painter.setWalls(!options.walls));
  register("sample", [{ key: "KeyI" }], ({ painter }) => painter.startSampling());
  register("pasteInPlace", [{ key: "KeyV", modifiers: [CONTROL, SHIFT] }], ({ painter }) => painter.paste(true));
  for (const [name, x, y] of [["Left", -1, 0], ["Right", 1, 0], ["Up", 0, -1], ["Down", 0, 1]] as const) {
    register(
      `nudge${name}`,
      [{ key: `Arrow${name}` }, { key: `Arrow${name}`, modifiers: [SHIFT] }],
      ({ painter }, { isShift }) => painter.nudge(x, y, isShift),
      { repeat: true },
    );
  }
}
