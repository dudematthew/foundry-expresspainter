<script lang="ts">
  interface Props {
    label: string;
    /** The label is only for screen readers, where several sliders share a heading. */
    bare?: boolean;
    value: number;
    min: number;
    max: number;
    /** Give small values more room, for sizes that range from hairline to huge. */
    curve?: boolean;
    percent?: boolean;
    unit?: string;
    /** What values are rounded to. */
    step?: number;
    /** Called while it moves, and with `true` when it was let go. */
    onslide?: (done: boolean) => void;
  }
  let { label, bare = false, value = $bindable(), min, max, curve = false, percent = false, unit = "", step = 1, onslide }: Props = $props();

  const POWER = 2.5;
  const position = $derived(((value - min) / (max - min)) ** (curve ? 1 / POWER : 1));
  const text = $derived(percent ? `${Math.round(value * 100)}%` : `${Number(value.toFixed(2))} ${unit}`.trim());

  function slide(event: Event & { currentTarget: HTMLInputElement }): void {
    const at = Number(event.currentTarget.value) ** (curve ? POWER : 1);
    const next = min + at * (max - min);
    value = percent ? Math.round(next * 100) / 100 : Math.round(next / step) * step;
    onslide?.(false);
  }
</script>

<label class={{ bare }}>
  {#if !bare}<span>{label}</span>{/if}
  <input type="range" min="0" max="1" step="0.01" value={position} aria-label={label} aria-valuetext={text} oninput={slide}
    onpointerdown={() => onslide?.(false)} onpointerup={() => onslide?.(true)} onchange={() => onslide?.(true)} onpointercancel={() => onslide?.(true)} />
  <output>{text}</output>
</label>

<style>
  label {
    display: grid;
    grid-template-columns: 76px 1fr 46px;
    align-items: center;
    gap: 6px;
    font-size: var(--font-size-13);
    line-height: 1.2;
  }
  .bare {
    grid-template-columns: 1fr 46px;
  }
  input {
    min-width: 0;
    margin: 0;
  }
  output {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
