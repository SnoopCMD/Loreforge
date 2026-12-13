<script lang="ts">
  // Ligne sélectionnable (journal de quêtes, listes) : titre, lieu, méta.
  interface Props {
    title: string;
    place?: string;
    meta?: string;
    selected?: boolean;
    onclick?: () => void;
  }

  let { title, place, meta, selected = false, onclick }: Props = $props();
</script>

<button class="item" class:selected aria-pressed={selected} {onclick}>
  <span class="title">{title}</span>
  {#if place || meta}
    <span class="line">
      {#if place}<span>{place}</span>{/if}
      {#if meta}<span class="meta">{meta}</span>{/if}
    </span>
  {/if}
</button>

<style>
  .item {
    position: relative;
    display: grid;
    gap: 2px;
    width: 100%;
    padding: var(--lf-space-3) var(--lf-space-4);
    text-align: left;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--lf-radius-md);
    cursor: pointer;
    transition:
      background var(--lf-dur-fast) var(--lf-ease),
      border-color var(--lf-dur-fast) var(--lf-ease);
  }
  .item:hover {
    background: var(--lf-surface-sunken);
  }
  .item.selected {
    background: var(--lf-surface-raised);
    border-color: var(--lf-border);
    box-shadow: var(--lf-shadow-sm);
  }
  .item.selected::before {
    content: "";
    position: absolute;
    left: -1px;
    top: 22%;
    bottom: 22%;
    width: 3px;
    border-radius: 2px;
    background: var(--lf-accent);
  }
  .title {
    font-weight: 500;
  }
  .line {
    display: flex;
    justify-content: space-between;
    gap: var(--lf-space-3);
    font-size: var(--lf-text-xs);
    color: var(--lf-text-faint);
  }
  .meta {
    font-family: var(--lf-font-label);
    font-size: 0.95rem;
  }
</style>
