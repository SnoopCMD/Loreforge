<script lang="ts">
  import type { Snippet } from "svelte";

  // Carte : une feuille posée sur le papier. `raised` la décolle un peu plus.
  interface Props {
    title?: string;
    subtitle?: string;
    raised?: boolean;
    padded?: boolean;
    children: Snippet;
  }

  let { title, subtitle, raised = false, padded = true, children }: Props = $props();
</script>

<section class="panel" class:raised class:padded>
  {#if title}
    <header>
      <h3>{title}</h3>
      {#if subtitle}<p class="sub">{subtitle}</p>{/if}
    </header>
  {/if}
  {@render children()}
</section>

<style>
  .panel {
    background: var(--lf-surface);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    box-shadow: var(--lf-shadow-sm);
  }
  .padded {
    padding: var(--lf-space-6);
  }
  .raised {
    background: var(--lf-surface-raised);
    box-shadow: var(--lf-shadow);
  }
  header {
    margin-bottom: var(--lf-space-4);
  }
  h3 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-xl);
    line-height: 1.15;
  }
  .sub {
    margin-top: var(--lf-space-1);
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
</style>
