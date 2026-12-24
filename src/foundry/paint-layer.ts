import { TOOLS } from "../tools";
import { LAYER_NAME } from "./constants";
import { Painter } from "./painter";
import { toolclip } from "./toolclips";

/** The Foundry side of painting: an interaction layer like Tiles or Walls, with its own scene controls. */
export class PaintLayer extends foundry.canvas.layers.InteractionLayer {
  readonly painter = new Painter();

  static get current(): PaintLayer | undefined {
    return (canvas as unknown as Record<string, PaintLayer | undefined>)[LAYER_NAME];
  }

  static override get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, { name: LAYER_NAME, zIndex: 900 });
  }

  /** Hooks are named after this: drawPaintLayer, activatePaintLayer and so on. */
  override get hookName(): string {
    return "PaintLayer";
  }

  /** Called by SceneControls for every interaction layer. */
  static prepareSceneControls() {
    if (!game.user.isGM) return null;
    const names = Object.keys(TOOLS) as Array<keyof typeof TOOLS>;
    const tools: Record<string, object> = Object.fromEntries(
      names.map((name, order) => [
        name,
        { name, order, icon: TOOLS[name].icon, title: `EXPRESS_PAINTER.Tool.${name}`, toolclip: toolclip(name) },
      ]),
    );
    tools.panel = {
      name: "panel",
      order: names.length,
      icon: "fa-solid fa-layer-group",
      title: "EXPRESS_PAINTER.Panel.Show",
      button: true,
      onChange: () => PaintLayer.current?.painter.showPanel(),
    };
    return {
      name: LAYER_NAME,
      order: 4, // Right after Foundry's drawing tools.
      title: "EXPRESS_PAINTER.Title",
      icon: "fa-solid fa-palette",
      activeTool: "brush",
      onChange: (_event: Event, active: boolean) => {
        if (active) PaintLayer.current?.activate();
      },
      onToolChange: () => PaintLayer.current?.painter.onToolChange(),
      tools,
    };
  }

  protected override async _draw(options: never): Promise<void> {
    await super._draw(options);
    await this.painter.open(this);
  }

  protected override async _tearDown(options: never): Promise<void> {
    this.painter.close();
    await super._tearDown(options);
  }

  protected override _activate(): void {
    this.cursor = "crosshair";
    this.painter.activate();
  }

  protected override _deactivate(): void {
    this.painter.deactivate();
  }

  protected override _canDragLeftStart(): boolean {
    return false;
  }

  /** Foundry's own Ctrl+Z ends up here. */
  protected _onUndoKey(): boolean {
    this.painter.undo();
    return true;
  }

  // @ts-expect-error fvtt-types has the return type wrong: Foundry 13 expects a boolean.
  protected override _onDeleteKey(): boolean {
    return this.painter.stepBack() || this.painter.remove();
  }

  /** Foundry's Ctrl+C, Ctrl+X and Ctrl+V. */
  protected _onCopyKey(): boolean {
    return this.painter.copy();
  }

  protected _onCutKey(): boolean {
    return this.painter.cut();
  }

  protected _onPasteKey(): boolean {
    return this.painter.paste(false);
  }

  /** Foundry's Ctrl+A. */
  protected _onSelectAllKey(): boolean {
    return this.painter.selectAll();
  }
}
