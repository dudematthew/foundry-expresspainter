<script lang="ts">
  import { t } from "../foundry/constants";
  import type { Painter } from "../foundry/painter";
  import type { LayerMeta } from "../core/types";
  import Slider from "./Slider.svelte";
  import { view } from "./state.svelte";

  let { painter }: { painter: Painter } = $props();

  const FIXED_ICONS = {
    foreground: "fa-cloud",
    tokens: "fa-user",
    drawings: "fa-pencil",
    tiles: "fa-cubes",
    background: "fa-map",
  };

  /** Bright enough for a dark panel and dark enough for a light one. */
  const COLORS = ["", "#d9534f", "#e08a2e", "#c9a81e", "#5a9e4b", "#2f9e9e", "#4a86d8", "#9566cf", "#c95a9a"];

  let dragged: string | null = $state(null);
  let over: { id: string; side: "above" | "below" } | null = $state(null);
  let renaming: string | null = $state(null);

  const current = $derived(view.stack.find((row) => row.id === view.selected));
  const id = $derived(view.selected ?? "");
  const markOf = (row: string) => (over?.id === row ? over.side : undefined);
  const meta = $derived(current?.kind === "paint" ? current.meta : null);

  /** Onto another paint layer, that is. Merging past Tiles or Tokens would change what covers what. */
  const mergeable = $derived(view.stack[view.stack.findIndex((row) => row.id === view.selected) + 1]?.kind === "paint");

  function dragOver(event: DragEvent, id: string): void {
    if (!dragged) return;
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const above = event.clientY < box.top + box.height / 2 || id === "background";
    over = { id, side: above ? "above" : "below" };
  }

  function drop(event: DragEvent): void {
    if (!dragged || !over) return;
    event.preventDefault();
    painter.moveLayer(dragged, over.id, over.side);
    dragged = over = null;
  }

  /** Leaving the name field for one of the colors next to it isn't leaving. */
  function leave(event: FocusEvent & { currentTarget: HTMLElement }, id: string): void {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    rename(id, event.currentTarget.querySelector("input")?.value ?? "");
  }

  function recolor(id: string, color: string, now: string): void {
    if (color !== now) painter.setLayer(id, "color", color);
  }

  function rename(id: string, name: string): void {
    if (renaming !== id) return;
    renaming = null;
    const old = view.stack.find((row) => row.id === id);
    if (name.trim() && old?.kind === "paint" && old.meta.name !== name.trim()) painter.setLayer(id, "name", name.trim());
  }

  function onKey(event: KeyboardEvent, id: string): void {
    if (event.target !== event.currentTarget) return;
    const step = event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : null;
    if (step) painter.nudgeLayer(id, step);
    else if (event.key === "Enter" || event.key === " ") painter.select(id);
    else if (event.key === "F2") renaming = id;
    // Unless something on the map is selected, which is what Delete is about then.
    else if (event.key === "Delete" && !view.area && !view.picked) painter.deleteLayer(id);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  const repeats = (layer: LayerMeta): boolean => typeof layer.repeat === "number";

  const focus = (input: HTMLInputElement) => {
    input.focus();
    input.select();
  };
</script>

{#snippet toggle(id: string, layer: LayerMeta, field: "visible" | "gm" | "locked", on: string, off: string)}
  <button type="button" class={["action", { dim: layer[field] === (field === "visible") }]} aria-pressed={layer[field]}
    aria-label={t(`Layer.${field}`)} data-tooltip={t(`Layer.${field}`)}
    onclick={(e) => { e.stopPropagation(); painter.setLayer(id, field, !layer[field]); }}>
    <i class="fa-solid {layer[field] ? on : off}" inert></i>
  </button>
{/snippet}

{#snippet repeat(id: string, layer: LayerMeta)}
  <button type="button" class={["action", { dim: !repeats(layer) }]} aria-pressed={repeats(layer)} aria-label={t("Layer.repeat")} data-tooltip={t("Layer.repeatHint")}
    onclick={(e) => { e.stopPropagation(); painter.setLayer(id, "repeat", repeats(layer) ? null : 0); }}>
    <i class="fa-solid fa-repeat" inert></i>
  </button>
{/snippet}

{#snippet action(icon: string, label: string, run: () => void, disabled = false)}
  <button type="button" class="action" aria-label={t(label)} data-tooltip={t(label)} {disabled} onclick={run}>
    <i class="fa-solid {icon}" inert></i>
  </button>
{/snippet}

<section>
  <header>
    <strong>{t("Layer.Heading")}</strong>
    {@render action("fa-rotate-left", "Action.undo", () => painter.undo(), !view.canUndo)}
    {@render action("fa-rotate-right", "Action.redo", () => painter.redo(), !view.canRedo)}
    {@render action("fa-plus", "Action.add", () => painter.addLayer())}
  </header>

  <ol ondragleave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) over = null; }}>
    {#each view.stack as row (row.id)}
      {#if row.kind === "fixed"}
        <li class="fixed" data-drop={markOf(row.id)} ondragover={(e) => dragOver(e, row.id)} ondrop={drop}>
          <i class="fa-solid {FIXED_ICONS[row.id]}" inert></i>{t(`Fixed.${row.id}`)}
        </li>
      {:else}
        <li data-drop={markOf(row.id)} style:--label={row.meta.color || null}
          class={["paint", { selected: row.id === view.selected, unseen: !row.meta.visible, labelled: !!row.meta.color, dragged: row.id === dragged }]}
          draggable={renaming !== row.id}
          ondragstart={(e) => { dragged = row.id; e.dataTransfer?.setData("text/plain", row.meta.name); }}
          ondragend={() => (dragged = over = null)} ondragover={(e) => dragOver(e, row.id)} ondrop={drop}>
          {@render toggle(row.id, row.meta, "visible", "fa-eye", "fa-eye-slash")}
          {#if renaming === row.id}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <div class="edit" role="group" aria-label={t("Layer.edit")} onfocusout={(e) => leave(e, row.id)}
              onkeydown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") renaming = null;
              }}>
              <input type="text" value={row.meta.name} aria-label={t("Layer.rename")} {@attach focus}
                onkeydown={(e) => { if (e.key === "Enter") rename(row.id, e.currentTarget.value); }} />
              <div class="colors" role="radiogroup" aria-label={t("Layer.color")}>
                {#each COLORS as color (color)}
                  <button type="button" role="radio" aria-checked={(row.meta.color ?? "") === color}
                    aria-label={t(`Color.${COLORS.indexOf(color)}`)} data-tooltip={t(`Color.${COLORS.indexOf(color)}`)}
                    class={{ none: !color }} style:background={color || null}
                    onclick={() => recolor(row.id, color, row.meta.color ?? "")}></button>
                {/each}
              </div>
            </div>
          {:else}
            <div class="name" role="button" tabindex="0" aria-pressed={row.id === view.selected}
              data-tooltip={t("Layer.nameHint")} onclick={() => painter.select(row.id)}
              ondblclick={() => (renaming = row.id)} onkeydown={(e) => onKey(e, row.id)}>{row.meta.name}</div>
          {/if}
          {#if view.tool === "travel" || repeats(row.meta)}{@render repeat(row.id, row.meta)}{/if}
          {@render toggle(row.id, row.meta, "gm", "fa-user-secret", "fa-users")}
          {@render toggle(row.id, row.meta, "locked", "fa-lock", "fa-lock-open")}
        </li>
      {/if}
    {/each}
  </ol>

  {#if meta}
    <Slider label={t("Layer.opacity")} min={0} max={1} percent
      bind:value={() => meta.opacity, (v) => painter.setLayer(id, "opacity", v)} />
    {#if view.heavy.includes(id)}
      <p>{t("Layer.heavy")} <button type="button" onclick={() => void painter.flatten(id)}>{t("Layer.flatten")}</button></p>
    {/if}
    {#if view.outside[id]}
      <p>{t(`Layer.Outside.${view.outside[id] === 1 ? "one" : "many"}`, { count: String(view.outside[id]) })} <button type="button" onclick={() => painter.clearOutside(id)}>{t("Layer.clearOutside")}</button></p>
    {/if}
    <footer>
      {@render action("fa-clone", "Action.duplicate", () => painter.duplicateLayer(id))}
      {@render action("fa-down-to-line", "Action.merge", () => void painter.mergeLayer(id), !mergeable)}
      {@render action("fa-image", "Action.flatten", () => void painter.flatten(id))}
      {@render action("fa-cube", "Action.toTile", () => void painter.toTile(id))}
      {@render action("fa-block-brick", "Action.wallsLines", () => void painter.toWalls(id, "lines"))}
      {@render action("fa-dungeon", "Action.wallsOutline", () => void painter.toWalls(id, "outline"))}
      {@render action("fa-broom", "Action.clear", () => painter.clearLayer(id))}
      {@render action("fa-trash", "Action.remove", () => painter.deleteLayer(id))}
    </footer>
  {/if}
</section>

<style>
  section {
    display: grid;
    gap: 6px;
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--color-fieldset-border);
  }
  header,
  footer {
    display: flex;
    gap: 4px;
  }
  header strong {
    flex: 1;
    align-self: center;
  }
  p {
    margin: 0;
    font-size: var(--font-size-12);
    line-height: 1.35;
    color: var(--color-text-subtle);
  }
  p button {
    display: inline;
    width: auto;
    height: auto;
    min-height: 0;
    padding: 0;
    border: none;
    background: none;
    box-shadow: none;
    color: inherit;
    font-size: inherit;
    text-decoration: underline;
  }
  footer .action {
    flex: 1;
    min-width: 0;
  }
  ol {
    max-height: 320px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
    margin: 0;
    border-radius: 4px;
  }
  .paint {
    min-height: 30px;
    padding: 0 2px;
    cursor: grab;
  }
  .paint:hover {
    background: color-mix(in srgb, currentColor 10%, transparent);
  }
  .paint.selected {
    background: var(--color-warm-2);
    color: var(--color-light-1);
  }
  .paint.labelled {
    padding-left: 6px;
    background: color-mix(in srgb, var(--label) 28%, transparent);
    box-shadow: inset 4px 0 var(--label);
  }
  .paint.labelled:hover {
    background: color-mix(in srgb, var(--label) 42%, transparent);
  }
  /* Its own color, dark enough for white text, and a frame so that the selected layer stands out from the others. */
  .paint.labelled.selected {
    background: color-mix(in srgb, var(--label) 72%, #000);
    box-shadow: inset 4px 0 var(--label), inset 0 0 0 1px var(--color-light-1);
  }
  .edit {
    flex: 1;
    min-width: 0;
    padding: 4px 0;
  }
  .colors {
    display: flex;
    gap: 4px;
    margin-top: 5px;
  }
  .colors button {
    flex: none;
    width: 14px;
    min-width: 0;
    height: 14px;
    min-height: 0;
    padding: 0;
    border: 1px solid rgb(0 0 0 / 0.5);
    border-radius: 50%;
    box-shadow: none;
  }
  .colors .none {
    background: linear-gradient(to top right, transparent 44%, #d9534f 44% 56%, transparent 56%), #fff;
  }
  .colors [aria-checked="true"] {
    outline: 2px solid var(--color-light-1);
    outline-offset: 1px;
  }
  .fixed {
    gap: 6px;
    padding: 3px 8px;
    font-size: var(--font-size-12);
    color: var(--color-text-subtle);
  }
  .fixed i {
    width: 16px;
    text-align: center;
  }
  li[data-drop]::after {
    content: "";
    position: absolute;
    inset-inline: 0;
    height: 2px;
    background: var(--color-warm-1);
    pointer-events: none;
  }
  li[data-drop="above"]::after {
    top: -1px;
  }
  li[data-drop="below"]::after {
    bottom: -1px;
  }
  .dragged {
    opacity: 0.4;
  }
  .unseen .name {
    opacity: 0.5;
  }
  .name {
    flex: 1;
    min-width: 0;
    padding: 5px 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    border-radius: 3px;
  }
  /* Also after a click, to show that Delete is about the layer now. */
  .name:focus {
    outline: 1px dashed currentColor;
    outline-offset: -2px;
  }
  li input {
    width: 100%;
    height: 24px;
  }
  .action {
    width: 26px;
    min-height: 0;
    height: 26px;
    padding: 0;
  }
  .action i {
    margin: 0;
  }
  li .action {
    border: none;
    background: none;
    color: inherit;
    box-shadow: none;
  }
  li .dim {
    opacity: 0.35;
  }
  li .action:hover {
    opacity: 1;
  }
</style>
