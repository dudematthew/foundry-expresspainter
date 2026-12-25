<script lang="ts">
  import { t } from "../foundry/constants";
  import { stamps } from "../foundry/stamps";
  import Slider from "./Slider.svelte";
  import { options, view } from "./state.svelte";

  let file: HTMLInputElement | undefined = $state();

  async function load(input: HTMLInputElement): Promise<void> {
    const [chosen] = input.files ?? [];
    if (chosen) await stamps.import(chosen);
    // Or choosing the same file again would do nothing.
    input.value = "";
  }

  /** With this many stamps, looking for one takes longer than typing its name. */
  const MANY = 12;
  let search = $state("");
  const words = $derived(view.stamps.length > MANY ? search.toLowerCase().split(/\s+/).filter(Boolean) : []);
  const groups = $derived.by(() => {
    const found = view.stamps.filter(({ name, group }) => words.every((word) => `${group} ${name}`.toLowerCase().includes(word)));
    return [...new Set(found.map(({ group }) => group))].map((name) => ({ name, stamps: found.filter(({ group }) => group === name) }));
  });
  // While searching, everything that fits is shown.
  const isClosed = (group: string) => !words.length && options.closedStamps.includes(group);
  const toggle = (group: string) =>
    (options.closedStamps = options.closedStamps.includes(group) ? options.closedStamps.filter((g) => g !== group) : [...options.closedStamps, group]);

  const chosen = $derived(view.stamps.find((s) => s.id === options.stamp));
</script>

{#if view.stamps.length}
  {#if view.stamps.length > MANY}
    <input type="search" class="search" placeholder={t("Stamp.search")} aria-label={t("Stamp.search")} bind:value={search}
      onkeydown={(e) => { e.stopPropagation(); if (e.key === "Escape") search = ""; }} />
  {/if}
  <div class="stamps" role="radiogroup" aria-label={t("Stamp.Heading")}>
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
          <button type="button" role="radio" aria-checked={options.stamp === id} aria-label={name} data-tooltip={name}
            class={["stamp", { on: options.stamp === id }]} style:background-image={thumb ? `url("${thumb}")` : null}
            onclick={() => (options.stamp = options.stamp === id ? null : id)}>{thumb ? "" : name}{#if walls}<i class="fa-solid fa-block-brick" inert></i>{/if}</button>
        {/each}
      {/if}
    {:else}
      <p class="none">{t("Stamp.NotFound")}</p>
    {/each}
  </div>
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
    <Slider label={t("Stamp.size")} bind:value={options.stampSize} min={0.25} max={4} percent />
  {/if}
{:else}
  <p>{t("Stamp.None")}</p>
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
  }
  .stamp {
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
  p {
    margin: 0;
    line-height: 1.35;
  }
</style>
