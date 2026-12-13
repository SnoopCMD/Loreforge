<script lang="ts">
  // Indice de richesse global (0-10) en anneau, chiffre au centre.
  let { value, size = 44 }: { value: number | null; size?: number } = $props();

  const R = 18;
  const C = 2 * Math.PI * R;
  const ratio = $derived(value === null ? 0 : Math.max(0, Math.min(10, value)) / 10);
</script>

<span
  class="ring"
  style="--size: {size}px"
  title={value === null ? "Richesse non mesurée" : `Indice de richesse : ${value}/10`}
>
  <svg viewBox="0 0 44 44" width={size} height={size} aria-hidden="true">
    <circle cx="22" cy="22" r={R} class="track" />
    <circle
      cx="22"
      cy="22"
      r={R}
      class="value"
      stroke-dasharray={C}
      stroke-dashoffset={C * (1 - ratio)}
    />
  </svg>
  <span class="num">{value === null ? "–" : value}</span>
  <span class="visually-hidden">
    {value === null ? "Richesse non mesurée" : `Indice de richesse ${value} sur 10`}
  </span>
</span>

<style>
  .ring {
    position: relative;
    display: inline-grid;
    place-items: center;
    width: var(--size);
    height: var(--size);
    flex: none;
  }
  svg {
    position: absolute;
    inset: 0;
    transform: rotate(-90deg);
  }
  circle {
    fill: none;
    stroke-width: 3;
  }
  .track {
    stroke: var(--lf-border);
  }
  .value {
    stroke: var(--lf-live);
    stroke-linecap: round;
    transition: stroke-dashoffset var(--lf-dur-slow) var(--lf-ease-out);
  }
  .num {
    font-family: var(--lf-font-mono);
    font-size: 0.8rem;
    font-weight: 500;
  }
</style>
