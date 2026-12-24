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

  const chosen = $derived(view.stamps.find((s) => s.id === options.stamp));
</script>

{#if view.stamps.length}
  <div class="stamps" role="radiogroup" aria-label={t("Stamp.Heading")}>
    {#each view.stamps as { id, name, thumb, walls } (id)}
      <button type="button" role="radio" aria-checked={options.stamp === id} aria-label={name} data-tooltip={name}
        class={{ on: options.stamp === id }} style:background-image={thumb ? `url("${thumb}")` : null}
        onclick={() => (options.stamp = options.stamp === id ? null : id)}>{thumb ? "" : name}{#if walls}<i class="fa-solid fa-block-brick" inert></i>{/if}</button>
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
  <button type="button" class="place" data-tooltip={t("Stamp.folderHint")} onclick={() => stamps.choose()}>
    <i class="fa-solid {view.stampFolder ? "fa-folder-open" : "fa-folder"}" inert></i><span>{view.stampFolder ?? t("Stamp.folder")}</span>
  </button>
  {#if view.stampFolder}
    <button type="button" class="leave" aria-label={t("Stamp.leave")} data-tooltip={t("Stamp.leave")} onclick={() => void stamps.leave()}>
      <i class="fa-solid fa-xmark" inert></i>
    </button>
  {/if}
</div>
<div class="files">
  <button type="button" data-tooltip={t("Stamp.importHint")} onclick={() => file?.click()}><i class="fa-solid fa-file-import" inert></i>{t("Stamp.import")}</button>
  <button type="button" data-tooltip={t("Stamp.exportHint")} disabled={!view.stamps.length} onclick={() => void stamps.export()}><i class="fa-solid fa-file-export" inert></i>{t("Stamp.export")}</button>
  <input type="file" accept=".json,application/json" hidden bind:this={file} onchange={(e) => void load(e.currentTarget)} />
</div>

<style>
  .stamps {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
    max-height: 210px;
    padding: 2px;
    overflow-y: auto;
  }
  .stamps button {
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
  .stamps button {
    position: relative;
  }
  .stamps i {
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
  .files .place {
    min-width: 0;
  }
  .place span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .files .leave {
    flex: none;
    width: 30px;
    padding: 0;
  }
  .leave i {
    margin: 0;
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
