<script lang="ts">
  import { t } from "../foundry/constants";
  import type { Painter } from "../foundry/painter";
  import LayerStack from "./LayerStack.svelte";
  import PaintPicker from "./PaintPicker.svelte";
  import Slider from "./Slider.svelte";
  import { isFreehand, options, sizeKey, view } from "./state.svelte";

  let { painter }: { painter: Painter } = $props();

  const BRUSHES = [
    ["pencil", "fa-pencil"],
    ["ink", "fa-pen-nib"],
    ["marker", "fa-paint-roller"],
    ["chalk", "fa-scribble"],
  ] as const;

  const SELECTS = [
    ["box", "fa-square-dashed"],
    ["lasso", "fa-lasso"],
  ] as const;

  const WELLS = [
    ["fill", "fillOn"],
    ["line", "lineOn"],
  ] as const;

  /** Which of a shape's two paints the palette sets. */
  let well: "line" | "fill" = $state("fill");
  const hasFill = $derived(view.tool !== "line");
  const editing = $derived(hasFill ? well : "line");
</script>

<section class="tool">
  {#if view.tool === "brush"}
    <div class="segments" role="radiogroup" aria-label={t("Brush.Label")}>
      {#each BRUSHES as [kind, icon] (kind)}
        <button type="button" role="radio" aria-checked={options.brush === kind} class={{ on: options.brush === kind }}
          data-tooltip={t(`Brush.${kind}Hint`)} onclick={() => (options.brush = kind)}>
          <i class="fa-solid {icon}" inert></i><span>{t(`Brush.${kind}`)}</span>
        </button>
      {/each}
    </div>
    <PaintPicker bind:value={options.paint} />
  {:else if view.tool === "move"}
    <div class="segments" role="radiogroup" aria-label={t("Move.How")}>
      {#each SELECTS as [kind, icon] (kind)}
        <button type="button" role="radio" aria-checked={options.select === kind} class={{ on: options.select === kind }}
          data-tooltip={t(`Move.${kind}Hint`)} onclick={() => (options.select = kind)}>
          <i class="fa-solid {icon}" inert></i><span>{t(`Move.${kind}`)}</span>
        </button>
      {/each}
    </div>
    <div class="picked">
      <span>{view.picked ? t("Move.Selected", { count: String(view.picked) }) : t("Move.None")}</span>
      <button type="button" disabled={!view.picked} aria-label={t("Move.duplicate")} data-tooltip={t("Move.duplicate")} onclick={() => painter.duplicate()}>
        <i class="fa-solid fa-clone" inert></i>
      </button>
      <button type="button" disabled={!view.picked} aria-label={t("Move.remove")} data-tooltip={t("Move.remove")} onclick={() => painter.remove()}>
        <i class="fa-solid fa-trash" inert></i>
      </button>
    </div>
  {:else if view.tool !== "eraser"}
    {#if hasFill}
      <div class="segments">
        {#each WELLS as [kind, flag] (kind)}
          <div class={["well", { on: editing === kind }]}>
            <input type="checkbox" bind:checked={options[flag]} aria-label={t(`Shape.${kind}`)} />
            <button type="button" aria-pressed={editing === kind} onclick={() => { well = kind; options[flag] = true; }}>
              {t(`Shape.${kind}`)}
            </button>
          </div>
        {/each}
      </div>
    {/if}
    {#if editing === "fill"}
      <PaintPicker bind:value={options.fill} />
    {:else}
      <PaintPicker bind:value={options.paint} />
    {/if}
  {/if}

  {#if view.tool !== "move"}
    {#if isFreehand()}
      <Slider label={t("Option.size")} bind:value={options.sizes[sizeKey()]} min={1} max={600} curve unit="px" />
    {:else}
      <Slider label={t("Option.lineWidth")} bind:value={options.lineWidth} min={1} max={600} curve unit="px" />
    {/if}
    {#if view.tool !== "eraser"}
      <Slider label={t("Option.opacity")} bind:value={options.opacity} min={0.05} max={1} percent />
    {/if}
    <Slider label={t("Option.soft")} bind:value={options.soft} min={0} max={1} percent />
    {#if isFreehand() || view.tool === "free"}
      <Slider label={t("Option.smooth")} bind:value={options.smooth} min={0} max={1} percent />
    {/if}
  {/if}

  {#if !isFreehand()}
    <div class="checks">
      {#if view.tool !== "free"}
        <label data-tooltip={t("Option.snapHint")}><input type="checkbox" bind:checked={options.snap} />{t("Option.snap")}</label>
      {/if}
      {#if view.tool !== "move"}
        <label data-tooltip={t("Option.wallsHint")}><input type="checkbox" bind:checked={options.walls} />{t("Option.walls")}</label>
      {/if}
    </div>
  {/if}
  <p class="tip">{t(`Tip.${view.tool}`)}</p>
</section>

<LayerStack {painter} />

<style>
  .tool {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .segments {
    display: flex;
    gap: 4px;
  }
  .segments > * {
    flex: 1;
    min-width: 0;
  }
  .segments > button {
    display: grid;
    justify-items: center;
    gap: 3px;
    height: auto;
    padding: 6px 2px;
    font-size: var(--font-size-11);
    line-height: 1;
  }
  .segments i {
    margin: 0;
    font-size: var(--font-size-14);
  }
  .on {
    border-color: var(--color-warm-1);
    box-shadow: 0 0 0 1px var(--color-warm-1);
  }
  .well {
    display: flex;
    align-items: center;
    padding-left: 6px;
    border: 1px solid var(--color-fieldset-border);
    border-radius: 4px;
  }
  .well.on {
    border-color: var(--color-warm-1);
  }
  .well button {
    flex: 1;
    min-width: 0;
    border: none;
    background: none;
    box-shadow: none;
  }
  .picked {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .picked span {
    flex: 1;
  }
  .picked button {
    width: 30px;
    height: 28px;
    padding: 0;
  }
  .picked i {
    margin: 0;
  }
  .checks {
    display: flex;
    gap: 14px;
  }
  .checks label {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .tip {
    margin: 0;
    font-size: var(--font-size-12);
    line-height: 1.35;
    color: var(--color-text-subtle);
  }
</style>
