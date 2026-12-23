<script lang="ts">
  interface Props {
    label: string;
    value: number;
    min: number;
    max: number;
    /** Give small values more room, for sizes that range from hairline to huge. */
    curve?: boolean;
    percent?: boolean;
    unit?: string;
  }
  let { label, value = $bindable(), min, max, curve = false, percent = false, unit = "" }: Props = $props();

  const POWER = 2.5;
  const position = $derived(((value - min) / (max - min)) ** (curve ? 1 / POWER : 1));
  const text = $derived(percent ? `${Math.round(value * 100)}%` : `${Math.round(value)} ${unit}`.trim());

  function slide(event: Event & { currentTarget: HTMLInputElement }): void {
    const at = Number(event.currentTarget.value) ** (curve ? POWER : 1);
    const next = min + at * (max - min);
    value = percent ? Math.round(next * 100) / 100 : Math.round(next);
  }
</script>

<label>
  <span>{label}</span>
  <input type="range" min="0" max="1" step="0.01" value={position} aria-valuetext={text} oninput={slide} />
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
