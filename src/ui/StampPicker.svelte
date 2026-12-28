<script lang="ts" module>
  import { DEFAULTS } from "./state.svelte";

  /** Drawn as they come out on the map, so that the pictures can't promise anything else. */
  const pictures = new Map<Thing, string>();
  function pictureOf(thing: Thing): string {
    const size = 72;
    let picture = pictures.get(thing);
    if (!picture) {
      const ctx = scratchContext(size, size);
      ctx.lineJoin = ctx.lineCap = "round";
      const spots = thing === "rubble" ? [[20, 24], [50, 20], [34, 46], [57, 52], [14, 56]] : [[size / 2, size / 2]];
      spots.forEach(([x, y], i) => {
        const scale = spots.length > 1 ? 24 - i * 2 : size * 0.84;
        drawScattered(ctx, drawingOf({ x: x!, y: y! }, thing, scale, 0, 5 + i * 977), DEFAULTS.nature[thing], 0);
      });
      pictures.set(thing, (picture = ctx.canvas.toDataURL()));
    }
    return picture;
  }
</script>

<script lang="ts">
  import { t } from "../foundry/constants";
  import { stamps } from "../foundry/stamps";
  import { scratchContext } from "../core/materials";
  import { drawingOf, drawScattered, THINGS, type Thing } from "../core/scatter";
  import type { Painter } from "../foundry/painter";
  import PaintPicker from "./PaintPicker.svelte";
  import Slider from "./Slider.svelte";
  import { BROADEST, NATURE, naturalStamp, options, scattering, view } from "./state.svelte";

  let { painter }: { painter: Painter } = $props();
  const onslide = (done: boolean) => painter.preview(done);
  let file: HTMLInputElement | undefined = $state();

  async function load(input: HTMLInputElement): Promise<void> {
    const [chosen] = input.files ?? [];
    if (chosen) await stamps.import(chosen);
    // Or choosing the same file again would do nothing.
    input.value = "";
  }

  /** With this many stamps, looking for one takes longer than typing its name. */
  const MANY = 12;
  const natural = $derived(THINGS.map((thing) => ({ id: NATURE + thing, name: t(`Thing.${thing}`), thumb: pictureOf(thing), group: t("Thing.Label"), walls: false })));
  const all = $derived([...view.stamps, ...natural]);
  let search = $state("");
  const words = $derived(view.stamps.length > MANY ? search.toLowerCase().split(/\s+/).filter(Boolean) : []);
  const groups = $derived.by(() => {
    const found = all.filter(({ name, group }) => words.every((word) => `${group} ${name}`.toLowerCase().includes(word)));
    return [...new Set(found.map(({ group }) => group))].map((name) => ({ name, stamps: found.filter(({ group }) => group === name) }));
  });
  // While searching, everything that fits is shown.
  const isClosed = (group: string) => !words.length && options.closedStamps.includes(group);
  const toggle = (group: string) =>
    (options.closedStamps = options.closedStamps.includes(group) ? options.closedStamps.filter((g) => g !== group) : [...options.closedStamps, group]);

  const chosen = $derived(view.stamps.find((s) => s.id === options.stamp));
  const thing = $derived(naturalStamp());

  /** The stamps to scatter. Some may have been deleted since. */
  const mixed = $derived(all.filter(({ id }) => id in options.mix));
  const isOn = (id: string) => (scattering() ? id in options.mix : options.stamp === id);

  function choose(id: string): void {
    if (!scattering()) options.stamp = options.stamp === id ? null : id;
    else if (id in options.mix) leaveOut(id);
    else {
      options.mix[id] = 1;
      options.stamp = id;
    }
  }

  function leaveOut(id: string): void {
    delete options.mix[id];
    if (options.stamp === id) options.stamp = mixed.at(-1)?.id ?? null;
  }
</script>

{#if view.stamps.length > MANY}
  <input type="search" class="search" placeholder={t("Stamp.search")} aria-label={t("Stamp.search")} bind:value={search}
    onkeydown={(e) => { e.stopPropagation(); if (e.key === "Escape") search = ""; }} />
{/if}
<div class="stamps" role={scattering() ? "group" : "radiogroup"} aria-label={t("Stamp.Heading")}>
  {#each groups as { name: group, stamps: list } (group)}
    {#if group}
      <h4>
        <button type="button" class="group" aria-expanded={!isClosed(group)} onclick={() => toggle(group)}>
          <i class={["fa-solid", isClosed(group) ? "fa-caret-right" : "fa-caret-down"]} inert></i><span>{group}</span><small>{list.length}</small>
        </button>
      </h4>
    {/if}
    {#if !isClosed(group)}
      {#each list as { id, name, thumb, walls } (id)}
        <button type="button" role={scattering() ? "checkbox" : "radio"} aria-checked={isOn(id)} aria-label={name} data-tooltip={name}
          class={["stamp", { on: isOn(id) }]} style:background-image={thumb ? `url("${thumb}")` : null}
          onclick={() => choose(id)}>{thumb ? "" : name}{#if walls}<i class="fa-solid fa-block-brick" inert></i>{/if}</button>
      {/each}
    {/if}
  {:else}
    <p class="none">{t("Stamp.NotFound")}</p>
  {/each}
</div>
{#if !view.stamps.length}
  <p>{t("Stamp.None")}</p>
{/if}
{#if scattering()}
  {#if mixed.length > 1}
    <strong>{t("Scatter.share")}</strong>
    <div class="mix" role="group" aria-label={t("Scatter.Mix")}>
      {#each mixed as { id, name, thumb } (id)}
        <div class="share">
          <button type="button" class={["stamp", { on: options.stamp === id }]} aria-pressed={options.stamp === id} aria-label={name}
            data-tooltip={name} style:background-image={thumb ? `url("${thumb}")` : null} onclick={() => (options.stamp = id)}></button>
          <Slider bare label={`${t("Scatter.share")}: ${name}`} bind:value={options.mix[id]!} min={0.05} max={1} percent {onslide} />
          <button type="button" class="out" aria-label={t("Scatter.leaveOut")} data-tooltip={t("Scatter.leaveOut")} onclick={() => leaveOut(id)}>
            <i class="fa-solid fa-xmark" inert></i>
          </button>
        </div>
      {/each}
    </div>
  {/if}
  <Slider label={t("Scatter.width")} bind:value={options.scatter.width} min={0} max={BROADEST} step={0.25} curve unit={t("Scatter.squares")} {onslide} />
  <Slider label={t("Scatter.density")} bind:value={options.scatter.density} min={0} max={1} percent {onslide} />
  <Slider label={t("Stamp.size")} bind:value={options.stampSize} min={0.25} max={4} percent {onslide} />
  <Slider label={t("Scatter.vary")} bind:value={options.scatter.vary} min={0} max={1} percent {onslide} />
  <Slider label={t("Scatter.angle")} bind:value={options.scatter.angle} min={0} max={345} step={15} unit="°" {onslide} />
  <Slider label={t("Scatter.turn")} bind:value={options.scatter.turn} min={0} max={1} percent {onslide} />
  <label class="follow" data-tooltip={t("Scatter.followHint")}><input type="checkbox" bind:checked={options.scatter.follow} />{t("Scatter.follow")}</label>
  {#if thing && isOn(NATURE + thing)}
    <PaintPicker {painter} bind:value={options.nature[thing]} />
  {/if}
{:else}
  {#if chosen}
    <div class="chosen">
      <input type="text" value={chosen.name} aria-label={t("Stamp.rename")}
        onchange={(e) => void stamps.rename(chosen.id, e.currentTarget.value)}
        onkeydown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); }} />
      <button type="button" aria-label={t("Stamp.exportOne")} data-tooltip={t("Stamp.exportOne")} onclick={() => void stamps.export(chosen.id)}>
        <i class="fa-solid fa-file-export" inert></i>
      </button>
      <button type="button" aria-label={t("Stamp.remove")} data-tooltip={t("Stamp.remove")} onclick={() => void stamps.remove(chosen.id)}>
        <i class="fa-solid fa-trash" inert></i>
      </button>
    </div>
  {:else if thing}
    <PaintPicker {painter} bind:value={options.nature[thing]} />
  {/if}
  {#if chosen || thing}
    <Slider label={t("Stamp.size")} bind:value={options.stampSize} min={0.25} max={4} percent {onslide} />
  {/if}
{/if}
<div class="files">
  <button type="button" data-tooltip={t("Stamp.importHint")} onclick={() => file?.click()}><i class="fa-solid fa-file-import" inert></i>{t("Stamp.import")}</button>
  <button type="button" data-tooltip={t("Stamp.exportHint")} disabled={!view.stamps.length} onclick={() => void stamps.export()}><i class="fa-solid fa-file-export" inert></i>{t("Stamp.export")}</button>
  {#if view.stampLibrary}
    <button type="button" class="book" aria-label={t("Stamp.browse")} data-tooltip={t("Stamp.browse")} onclick={() => stamps.browse()}>
      <i class="fa-solid fa-atlas" inert></i>
    </button>
  {/if}
  <input type="file" accept=".json,application/json" hidden bind:this={file} onchange={(e) => void load(e.currentTarget)} />
</div>

<style>
  .stamps {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    /* Or the rows shrink to fit, and the pictures lie on top of each other. */
    grid-auto-rows: max-content;
    flex: none;
    gap: 5px;
    /* About five rows. The panel itself scrolls too if the screen is small. */
    max-height: 300px;
    padding: 2px;
    overflow-y: auto;
  }
  .stamp {
    width: 100%;
    height: auto;
    min-height: 0;
    aspect-ratio: 1;
    padding: 3px;
    overflow: hidden;
    border: 1px solid var(--color-fieldset-border);
    border-radius: 4px;
    box-shadow: none;
    /* Light enough for dark strokes, which most stamps are made of. */
    background: #cfc6b4 center / 88% no-repeat;
    color: #222;
    font-size: var(--font-size-10);
    position: relative;
  }
  .stamp i {
    position: absolute;
    right: 3px;
    bottom: 3px;
    margin: 0;
    font-size: var(--font-size-10);
  }
  .stamps .on {
    outline: 2px solid var(--color-warm-1);
    outline-offset: 1px;
  }
  .files {
    display: flex;
    gap: 4px;
  }
  .files button {
    flex: 1;
    min-height: 0;
    height: 28px;
    font-size: var(--font-size-12);
  }
  .files .book {
    flex: none;
    width: 30px;
    padding: 0;
  }
  .book i {
    margin: 0;
  }
  .stamps h4,
  .none {
    grid-column: 1 / -1;
    min-width: 0;
    margin: 0;
  }
  .group {
    display: flex;
    justify-content: flex-start;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 22px;
    min-height: 0;
    padding: 0 2px;
    border: none;
    box-shadow: none;
    background: none;
    font-size: var(--font-size-12);
    color: var(--color-text-subtle);
  }
  .group i {
    width: 8px;
    margin: 0;
  }
  .group span {
    flex: 1;
    overflow: hidden;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .search {
    height: 28px;
  }
  .chosen {
    display: flex;
    gap: 4px;
  }
  .chosen input {
    flex: 1;
    min-width: 0;
    height: 28px;
  }
  .chosen button {
    width: 30px;
    height: 28px;
    padding: 0;
  }
  .chosen i {
    margin: 0;
  }
  .mix {
    display: grid;
    gap: 4px;
    /* Four of them. */
    max-height: 128px;
    padding: 2px;
    overflow-y: auto;
  }
  .share {
    display: grid;
    grid-template-columns: 28px 1fr 24px;
    align-items: center;
    gap: 6px;
  }
  .share .on {
    outline: 2px solid var(--color-warm-1);
  }
  .out {
    width: 24px;
    height: 24px;
    min-height: 0;
    padding: 0;
    border: none;
    box-shadow: none;
    background: none;
  }
  .out i {
    margin: 0;
  }
  .follow {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  p {
    margin: 0;
    line-height: 1.35;
  }
</style>
