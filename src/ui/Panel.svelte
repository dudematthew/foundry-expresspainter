<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "../foundry/constants";
  import type { Painter } from "../foundry/painter";
  import LayerStack from "./LayerStack.svelte";
  import PaintPicker from "./PaintPicker.svelte";
  import Slider from "./Slider.svelte";
  import StampPicker from "./StampPicker.svelte";
  import WallSwitch from "./WallSwitch.svelte";
  import { isFreehand, options, scattering, sizeKey, view, WIDEST } from "./state.svelte";

  let { painter }: { painter: Painter } = $props();
  const onslide = (done: boolean) => painter.preview(done);
  const onlook = (done: boolean) => painter.preview(done, "stroke");
  const onsmooth = (done: boolean) => painter.preview(done, "smooth");

  /** Whatever else changes how the next stroke looks. */
  const choice = () => {
    const { brush, paint, fill, fillOn, lineOn, textFont, textPaint, textOutline, dungeon, stamp, stamping, mix, scatter, nature } = options;
    return JSON.stringify([brush, paint, fill, fillOn, lineOn, textFont, textPaint, textOutline, dungeon, stamp, stamping, Object.keys(mix), scatter.follow, nature]);
  };
  let chosen = choice();
  $effect(() => {
    const now = choice();
    if (now === chosen) return;
    chosen = now;
    untrack(() => painter.previewChoice());
  });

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

  const DIGS = [
    ["corridor", "fa-route"],
    ["room", "fa-square"],
  ] as const;

  const STAMPING = [
    ["place", "fa-stamp"],
    ["scatter", "fa-trees"],
  ] as const;

  const OPENINGS = [
    ["door", "fa-door-closed"],
    ["secret", "fa-user-secret"],
    ["window", "fa-window-frame"],
    ["wall", "fa-block-brick"],
  ] as const;

  const WELLS = [
    ["fill", "fillOn"],
    ["line", "lineOn"],
  ] as const;

  /** What Foundry offers for its own texts, and whatever is in use already. */
  const { FontConfig } = foundry.applications.settings.menus as unknown as { FontConfig: { getAvailableFonts(): string[] } };
  const fonts = $derived([...new Set([...FontConfig.getAvailableFonts(), options.textFont])].sort());

  const hasFill = $derived(view.tool !== "line");
  const editing = $derived(hasFill ? view.well : "line");

  /** For a selection. Something that can't have a fill only has its line to paint. */
  const look = $derived(view.look);
  const target = $derived(look?.fillable ? view.well : "line");

  /** Turning a paint on again takes the one that shapes are drawn with. */
  const toggle = (well: "fill" | "line", on: boolean) =>
    painter.recolor(well, on ? (well === "fill" ? options.fill : options.paint) : null);

  /** Only in development builds, so there is nothing to translate. */
  let copied = $state(false);
  async function copyLog(): Promise<void> {
    await game.clipboard.copyPlainText(painter.report());
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }
</script>

<section class="tool">
  {#if view.stencil && (scattering() || !["move", "stamp", "door", "text", "dungeon", "travel"].includes(view.tool))}
    <div class="stencil" role="status">
      <span>{t("Stencil.On")}</span>
      <button type="button" data-tooltip={t("Stencil.offHint")} onclick={() => painter.toggleStencil()}>{t("Stencil.Off")}</button>
    </div>
  {/if}
  {#if view.tool === "brush"}
    <div class="segments" role="radiogroup" aria-label={t("Brush.Label")}>
      {#each BRUSHES as [kind, icon] (kind)}
        <button type="button" role="radio" aria-checked={options.brush === kind} class={{ on: options.brush === kind }}
          data-tooltip={t(`Brush.${kind}Hint`)} onclick={() => (options.brush = kind)}>
          <i class="fa-solid {icon}" inert></i><span>{t(`Brush.${kind}`)}</span>
        </button>
      {/each}
    </div>
    <PaintPicker {painter} bind:value={options.paint} />
  {:else if view.tool === "move"}
    <div class="segments" role="radiogroup" aria-label={t("Move.How")}>
      {#each SELECTS as [kind, icon] (kind)}
        <button type="button" role="radio" aria-checked={options.select === kind} class={{ on: options.select === kind }}
          data-tooltip={t(`Move.${kind}Hint${options.whole ? "Whole" : ""}`)} onclick={() => (options.select = kind)}>
          <i class="fa-solid {icon}" inert></i><span>{t(`Move.${kind}`)}</span>
        </button>
      {/each}
    </div>
    <div class="picked">
      <span>{view.area ? t("Move.Area") : view.picked ? t("Move.Selected", { count: String(view.picked) }) : t("Move.None")}</span>
      {#if !options.whole}
        <button type="button" disabled={!view.area} aria-label={t("Move.stencil")} data-tooltip={t("Move.stencil")} onclick={() => painter.toggleStencil()}>
          <i class="fa-solid fa-brush" inert></i>
        </button>
      {/if}
      <button type="button" disabled={!view.picked && !view.area} aria-label={t("Move.token")} data-tooltip={t("Move.token")} onclick={() => painter.showActors()}>
        <i class="fa-solid fa-circle-user" inert></i>
      </button>
      <button type="button" disabled={!view.picked && !view.area} aria-label={t("Move.stamp")} data-tooltip={t("Move.stamp")} onclick={() => void painter.saveStamp()}>
        <i class="fa-solid fa-stamp" inert></i>
      </button>
      <button type="button" disabled={!view.picked && !view.area} aria-label={t("Move.duplicate")} data-tooltip={t("Move.duplicate")} onclick={() => painter.duplicate()}>
        <i class="fa-solid fa-clone" inert></i>
      </button>
      <button type="button" disabled={!view.picked && !view.area} aria-label={t("Move.remove")} data-tooltip={t("Move.remove")} onclick={() => painter.remove()}>
        <i class="fa-solid fa-trash" inert></i>
      </button>
    </div>
    {#if look}
      {#if look.fillable}
        <div class="segments">
          {#each WELLS as [kind] (kind)}
            <div class={["well", { on: target === kind }]}>
              <input type="checkbox" checked={look[kind] !== null} disabled={look[kind] !== null && !look[`${kind}CanGo`]}
                aria-label={t(`Shape.${kind}`)} onchange={(e) => toggle(kind, e.currentTarget.checked)} />
              <button type="button" aria-pressed={target === kind} onclick={() => (view.well = kind)}>{t(`Shape.${kind}`)}</button>
            </div>
          {/each}
        </div>
      {/if}
      <PaintPicker {painter} bind:value={() => look?.[target] ?? "", (paint) => painter.recolor(target, paint)} />
    {/if}
  {:else if view.tool === "door"}
    <strong>{t("Opening.Label")}</strong>
    <div class="segments" role="radiogroup" aria-label={t("Opening.Label")}>
      {#each OPENINGS as [kind, icon] (kind)}
        <button type="button" role="radio" aria-checked={options.opening === kind} class={{ on: options.opening === kind }}
          data-tooltip={t(`Opening.${kind}Hint`)} onclick={() => (options.opening = kind)}>
          <i class="fa-solid {icon}" inert></i><span>{t(`Opening.${kind}`)}</span>
        </button>
      {/each}
    </div>
  {:else if view.tool === "fill"}
    <PaintPicker {painter} bind:value={options.fill} />
  {:else if view.tool === "text"}
    <PaintPicker {painter} bind:value={options.textPaint} />
    <label class="font">{t("Text.font")}
      <select bind:value={options.textFont}>
        {#each fonts as font (font)}
          <option value={font} style:font-family={`"${font}"`}>{font}</option>
        {/each}
      </select>
    </label>
    <Slider label={t("Option.size")} bind:value={options.textSize} min={6} max={600} curve unit="px" {onslide} />
    <div class="checks">
      <label data-tooltip={t("Text.outlineHint")}><input type="checkbox" bind:checked={options.textOutline} />{t("Shape.line")}</label>
    </div>
  {:else if view.tool === "stamp"}
    <div class="segments" role="radiogroup" aria-label={t("Stamping.Label")}>
      {#each STAMPING as [how, icon] (how)}
        <button type="button" role="radio" aria-checked={options.stamping === how} class={{ on: options.stamping === how }}
          data-tooltip={t(`Stamping.${how}Hint`)} onclick={() => painter.setStamping(how)}>
          <i class="fa-solid {icon}" inert></i><span>{t(`Stamping.${how}`)}</span>
        </button>
      {/each}
    </div>
    <StampPicker {painter} />
  {:else if view.tool !== "eraser" && view.tool !== "travel"}
    {#if view.tool === "dungeon"}
      <div class="segments" role="radiogroup" aria-label={t("Dungeon.Label")}>
        {#each DIGS as [kind, icon] (kind)}
          <button type="button" role="radio" aria-checked={options.dungeon === kind} class={{ on: options.dungeon === kind }}
            data-tooltip={t(`Dungeon.${kind}Hint`)} onclick={() => (options.dungeon = kind)}>
            <i class="fa-solid {icon}" inert></i><span>{t(`Dungeon.${kind}`)}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if hasFill}
      <div class="segments">
        {#each WELLS as [kind, flag] (kind)}
          <div class={["well", { on: editing === kind }]}>
            <input type="checkbox" bind:checked={options[flag]} aria-label={t(`Shape.${kind}`)} />
            <button type="button" aria-pressed={editing === kind} onclick={() => { view.well = kind; options[flag] = true; }}>
              {t(`Shape.${kind}`)}
            </button>
          </div>
        {/each}
      </div>
    {/if}
    {#if editing === "fill"}
      <PaintPicker {painter} bind:value={options.fill} />
    {:else}
      <PaintPicker {painter} bind:value={options.paint} />
    {/if}
  {/if}

  {#if view.tool !== "move" && view.tool !== "stamp" && view.tool !== "door" && view.tool !== "travel"}
    {#if view.tool === "fill" || view.tool === "text"}
      <Slider label={t("Option.opacity")} bind:value={options.opacity} min={0.05} max={1} percent onslide={onlook} />
    {:else if isFreehand()}
      <Slider label={t("Option.size")} bind:value={options.sizes[sizeKey()]} min={1} max={600} curve unit="px" {onslide} />
    {:else}
      {#if view.tool === "dungeon" && options.dungeon === "corridor"}
        <Slider label={t("Dungeon.width")} bind:value={options.corridor} min={1} max={WIDEST} unit="sq" {onslide} />
      {/if}
      <Slider label={t("Option.lineWidth")} bind:value={options.lineWidth} min={1} max={600} curve unit="px" {onslide} />
    {/if}
    {#if view.tool !== "eraser" && view.tool !== "fill" && view.tool !== "text"}
      <Slider label={t("Option.opacity")} bind:value={options.opacity} min={0.05} max={1} percent onslide={onlook} />
    {/if}
    {#if view.tool !== "fill" && view.tool !== "text" && view.tool !== "dungeon"}
      <Slider label={t("Option.soft")} bind:value={options.soft} min={0} max={1} percent onslide={onlook} />
    {/if}
    {#if isFreehand() || view.tool === "free"}
      <Slider label={t("Option.smooth")} bind:value={options.smooth} min={0} max={1} percent onslide={onsmooth} />
    {/if}
  {/if}

  {#if !isFreehand() && view.tool !== "free" && view.tool !== "fill" && view.tool !== "text" && view.tool !== "dungeon" && !scattering()}
    <div class="checks">
      <label data-tooltip={t("Option.snapHint")}><input type="checkbox" bind:checked={options.snap} />{t("Option.snap")}</label>
      {#if view.tool === "move"}
        <label data-tooltip={t("Option.wholeHint")}>
          <input type="checkbox" bind:checked={() => options.whole, (whole) => painter.setWhole(whole)} />{t("Option.whole")}
        </label>
      {/if}
    </div>
  {/if}
  {#if !look || view.tool !== "move"}
    <p class="tip">{t(`Tip.${view.tool === "move" && options.whole ? "whole" : scattering() ? "scatter" : view.tool}`)}</p>
  {/if}
</section>

<WallSwitch {painter} />

<LayerStack {painter} />

{#if __DEV__}
  <button type="button" class="dev" onclick={copyLog}>{copied ? "Copied" : "Copy dev log"}</button>
{/if}

<style>
  /* Foundry cuts off what doesn't fit, and this panel is taller than some laptop screens. */
  :global(.express-painter .window-content) {
    max-height: calc(100vh - 130px);
    overflow-y: auto;
  }
  .dev {
    min-height: 0;
    margin-top: 8px;
    font-size: var(--font-size-11);
    opacity: 0.7;
  }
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
  .stencil {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 4px 4px 8px;
    border: 1px dashed var(--color-warm-1);
    border-radius: 4px;
    font-size: var(--font-size-12);
  }
  .stencil span {
    flex: 1;
  }
  .stencil button {
    width: auto;
    min-height: 0;
    height: 24px;
    font-size: inherit;
  }
  .font {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .font select {
    flex: 1;
    min-width: 0;
  }
  /* The field for typing on the map. It is outside the panel, and has to look like what comes out in the end. */
  :global(textarea.express-painter-text) {
    position: fixed;
    z-index: var(--z-index-canvas, 0);
    box-sizing: content-box;
    margin: 0;
    padding: 0;
    overflow: hidden;
    resize: none;
    border: none;
    outline: 1px dashed #fff;
    outline-offset: 3px;
    box-shadow: 0 0 0 4px rgb(0 0 0 / 0.25);
    background: none;
    text-align: center;
    white-space: pre;
    paint-order: stroke fill;
    min-height: 0;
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
