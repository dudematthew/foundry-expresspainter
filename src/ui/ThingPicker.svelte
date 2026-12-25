<script lang="ts" module>
  import { drawScattered, scatteredAt, THINGS, type Thing } from "../core/scatter";
  import { scratchContext } from "../core/materials";
  import { DEFAULTS } from "./state.svelte";

  const SIZE = 72;
  const pictures = new Map<Thing, string>();

  /** Drawn with the brush itself, so that it can't promise anything else. */
  function pictureOf(thing: Thing): string {
    let picture = pictures.get(thing);
    if (!picture) {
      const ctx = scratchContext(SIZE, SIZE);
      ctx.lineJoin = ctx.lineCap = "round";
      const spots = thing === "rubble" ? [[20, 24], [50, 20], [34, 46], [57, 52], [14, 56]] : [[SIZE / 2, SIZE / 2]];
      spots.forEach(([x, y], i) => {
        const item = scatteredAt({ x: x!, y: y! }, i, 4, thing, 1);
        drawScattered(ctx, { ...item, scale: spots.length > 1 ? 24 - i * 2 : SIZE * 0.84 }, DEFAULTS.scatter[thing].paint, 0);
      });
      pictures.set(thing, (picture = ctx.canvas.toDataURL()));
    }
    return picture;
  }
</script>

<script lang="ts">
  import { t } from "../foundry/constants";
  import { options } from "./state.svelte";
</script>

<div class="things" role="radiogroup" aria-label={t("Thing.Label")}>
  {#each THINGS as thing (thing)}
    <button type="button" role="radio" aria-checked={options.thing === thing} class={{ on: options.thing === thing }}
      aria-label={t(`Thing.${thing}`)} data-tooltip={t(`Thing.${thing}`)} style:background-image={`url(${pictureOf(thing)})`}
      onclick={() => (options.thing = thing)}></button>
  {/each}
</div>

<style>
  .things {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 5px;
  }
  button {
    width: 100%;
    height: auto;
    min-height: 0;
    aspect-ratio: 1;
    padding: 0;
    border: 1px solid var(--color-fieldset-border);
    border-radius: 4px;
    box-shadow: none;
    background: #cfc6b4 center / 92% no-repeat;
  }
  .on {
    outline: 2px solid var(--color-warm-1);
    outline-offset: 1px;
  }
</style>
