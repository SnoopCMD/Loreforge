<script lang="ts">
  // Monogramme : une page pliée dont le coin devient une flamme de forge.
  // `wordmark` ajoute le nom en serif éditoriale.
  // `inverted` : sur fond d'encre (rail, bandeaux sombres).
  let { size = 28, wordmark = true, inverted = false }: { size?: number; wordmark?: boolean; inverted?: boolean } = $props();
</script>

<span class="logo" class:inverted>
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect x="3" y="3" width="26" height="26" rx="7" class="plate" />
    <path d="M10 9h8l4 4v10H10z" class="page" />
    <path d="M18 9v4h4z" style="fill: var(--lf-accent)" />
    <path d="M13 17.5h6M13 20.5h4" fill="none" class="lines" stroke-width="1.4" stroke-linecap="round" />
  </svg>
  {#if wordmark}<span class="word">Loreforge</span>{/if}
</span>

<style>
  .logo {
    display: inline-flex;
    align-items: center;
    gap: var(--lf-space-2);
    color: var(--lf-text);
  }
  .word {
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1.35rem;
    line-height: 1;
    letter-spacing: 0.03em;
    text-transform: uppercase;
  }
  svg {
    flex: none;
  }
  .plate {
    fill: var(--lf-text);
  }
  .page {
    fill: var(--lf-surface);
  }
  .lines {
    stroke: var(--lf-text);
  }
  .inverted {
    color: var(--lf-on-ink);
  }
  .inverted .plate {
    fill: var(--lf-on-ink);
  }
  .inverted .page {
    fill: var(--lf-ink);
  }
  .inverted .lines {
    stroke: var(--lf-on-ink);
  }
</style>
