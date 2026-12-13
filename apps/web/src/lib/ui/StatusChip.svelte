<script lang="ts">
  // Pastille d'état : point coloré + libellé.
  let { label, tone = "dim" }: { label: string; tone?: "dim" | "live" | "accent" } = $props();
</script>

<span class="chip {tone}">{label}</span>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px 3px 8px;
    border-radius: var(--lf-radius-pill);
    background: color-mix(in oklab, var(--lf-surface-raised), transparent 10%);
    border: 1px solid var(--lf-border);
    font-size: 0.72rem;
    font-weight: 500;
    color: var(--lf-text-dim);
    white-space: nowrap;
  }
  .chip::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--lf-border-strong);
  }
  .live::before {
    background: var(--lf-live);
    box-shadow: 0 0 0 3px var(--lf-live-soft);
  }
  .accent::before {
    background: var(--lf-accent);
  }
</style>
