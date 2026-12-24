<script lang="ts">
  import { t } from "../foundry/constants";
  import type { Painter } from "../foundry/painter";
  import { WALL_TYPES } from "../foundry/wall-types";
  import { options, view } from "./state.svelte";

  let { painter }: { painter: Painter } = $props();
</script>

<section>
  <div class="row">
    <label data-tooltip={t("Wall.hint")}>
      <input type="checkbox" bind:checked={() => options.walls, (on) => painter.setWalls(on)} />
      <i class="fa-solid fa-block-brick" inert></i>{t("Wall.Heading")}
    </label>
    {#if options.walls}
      <select bind:value={options.wallType} aria-label={t("Wall.type")} data-tooltip={t("Wall.typeHint")}>
        {#each WALL_TYPES as type (type)}
          <option value={type}>{t(`Wall.${type}`)}</option>
        {/each}
      </select>
    {/if}
  </div>
  {#if view.offer}
    <div class="offer" role="status">
      <span>{t(`Wall.Stay.${view.offer.count === 1 ? "one" : "many"}`, { count: String(view.offer.count) })}</span>
      <button type="button" onclick={() => view.offer?.accept()}>{t(`Wall.Offer.${view.offer.kind === "move" ? "move" : "remove"}`)}</button>
    </div>
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--color-fieldset-border);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 5px;
    font-weight: bold;
  }
  select {
    width: 140px;
    height: 28px;
  }
  .offer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border: 1px solid var(--color-warm-1);
    border-radius: 4px;
    font-size: var(--font-size-12);
    line-height: 1.3;
  }
  .offer span {
    flex: 1;
  }
  .offer button {
    width: auto;
    height: auto;
    min-height: 26px;
    padding: 2px 8px;
    font-size: inherit;
  }
</style>
