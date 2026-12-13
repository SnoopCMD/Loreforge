<script lang="ts">
  // Raccourci clavier : libellé + touche.
  let { label, keys }: { label: string; keys: string } = $props();
</script>

<span class="hint">
  {label}
  <kbd>{keys}</kbd>
</span>

<style>
  .hint {
    display: inline-flex;
    align-items: center;
    gap: var(--lf-space-2);
    font-size: var(--lf-text-xs);
    color: var(--lf-text-faint);
  }
  kbd {
    min-width: 1.6em;
    padding: 0.1em 0.4em;
    border: 1px solid var(--lf-border);
    border-bottom-width: 2px;
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface-raised);
    font-family: var(--lf-font-mono);
    font-size: 0.7rem;
    text-align: center;
    color: var(--lf-text-dim);
  }
</style>
