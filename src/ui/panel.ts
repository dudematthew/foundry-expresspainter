import { mount, unmount } from "svelte";
import type { Painter } from "../foundry/painter";
import Panel from "./Panel.svelte";

/** A Foundry window with a Svelte component inside. Svelte keeps it current, so Foundry renders it only once. */
export class PainterPanel extends foundry.applications.api.ApplicationV2 {
  static override DEFAULT_OPTIONS = {
    id: "express-painter",
    classes: ["express-painter"],
    window: { title: "EXPRESS_PAINTER.Title", icon: "fa-solid fa-palette" },
    position: { width: 288, height: "auto" as const, top: 72 },
  };

  #component: Record<string, unknown> | null = null;

  constructor(private readonly painter: Painter) {
    const sidebar = document.getElementById("sidebar")?.offsetWidth || 300;
    super({ position: { left: Math.max(120, window.innerWidth - sidebar - 288 - 32) } });
  }

  protected override async _renderHTML(): Promise<null> {
    return null;
  }

  protected override _replaceHTML(_result: unknown, content: HTMLElement): void {
    this.#component ??= mount(Panel, { target: content, props: { painter: this.painter } });
  }

  /** Escape is for cancelling a stroke. The panel stays until you leave the paint tools or press its X. */
  override async close(options?: foundry.applications.api.ApplicationV2.ClosingOptions): Promise<this> {
    return options?.closeKey ? this : super.close(options);
  }

  protected override _onClose(options: never): void {
    super._onClose(options);
    if (this.#component) void unmount(this.#component);
    this.#component = null;
  }
}
