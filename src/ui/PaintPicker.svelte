<script lang="ts">
  import { MATERIALS } from "../core/materials";
  import type { Paint } from "../core/types";
  import { MODULE_ID, t } from "../foundry/constants";
  import type { Painter } from "../foundry/painter";
  import { options, view } from "./state.svelte";

  let { painter, value = $bindable() }: { painter: Painter; value: Paint } = $props();

  const COLORS = ["#1d1b1a", "#f5f1e6", "#8a8580", "#6b4a2f", "#a3341f", "#d9822b", "#e3c14d", "#4f7d3a", "#2f6f8f", "#6b4a8f"];
  const custom = $derived(value.startsWith("#") && !COLORS.includes(value) ? value : null);

  const materials = $derived([
    ...MATERIALS.map(({ id }) => ({ paint: `mat:${id}`, name: t(`Material.${id}`), url: `modules/${MODULE_ID}/materials/${id}.webp` })),
    ...options.images.map((path) => ({ paint: `img:${path}`, name: decodeURI(path.split("/").at(-1) ?? path), url: path })),
  ]);

  function addImage(): void {
    void new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      callback: (path: string) => {
        if (!options.images.includes(path)) options.images.push(path);
        value = `img:${path}`;
      },
    }).render({ force: true });
  }

  function removeImage(event: MouseEvent, paint: Paint): void {
    if (!paint.startsWith("img:")) return;
    event.preventDefault();
    options.images = options.images.filter((path) => `img:${path}` !== paint);
  }
</script>

<div class="swatches" role="radiogroup" aria-label={t("Paint.Colors")}>
  {#each COLORS as color (color)}
    <button type="button" role="radio" aria-checked={value === color} aria-label={color}
      class={{ on: value === color }} style:background={color} onclick={() => (value = color)}></button>
  {/each}
  <label class={["any", { on: custom }]} style:background={custom} data-tooltip={t("Paint.Custom")}>
    {#if !custom}<i class="fa-solid fa-palette" inert></i>{/if}
    <input type="color" aria-label={t("Paint.Custom")} value={custom ?? "#c0392b"} oninput={(e) => (value = e.currentTarget.value)} />
  </label>
  <button type="button" aria-pressed={view.sampling} class={{ on: view.sampling }} aria-label={t("Paint.Sample")}
    data-tooltip={t("Paint.Sample")} onclick={() => painter.startSampling()}>
    <i class="fa-solid fa-eye-dropper" inert></i>
  </button>
</div>
<div class="swatches textures" role="radiogroup" aria-label={t("Paint.Textures")}>
  {#each materials as { paint, name, url } (paint)}
    <button type="button" role="radio" aria-checked={value === paint} aria-label={name} data-tooltip={name}
      class={["material", { on: value === paint }]} style:background-image="url('{encodeURI(decodeURI(url)).replaceAll("'", "%27")}')"
      onclick={() => (value = paint)} oncontextmenu={(e) => removeImage(e, paint)}></button>
  {/each}
  <button type="button" class="material" aria-label={t("Paint.AddImage")} data-tooltip={t("Paint.AddImage")} onclick={addImage}>
    <i class="fa-solid fa-plus" inert></i>
  </button>
</div>

<style>
  .swatches {
    display: grid;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    gap: 4px;
  }
  button,
  .any {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    height: auto;
    min-height: 0;
    aspect-ratio: 1;
    padding: 0;
    border: 1px solid rgb(0 0 0 / 0.5);
    border-radius: 3px;
    box-shadow: none;
    font-size: var(--font-size-10);
    cursor: var(--cursor-pointer);
  }
  .swatches i {
    margin: 0;
  }
  .textures {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .material {
    aspect-ratio: 1.5;
    background-size: 160%;
  }
  .on {
    outline: 2px solid var(--color-warm-1);
    outline-offset: 1px;
  }
  .any input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: inherit;
  }
</style>
