<script lang="ts">
  import Diamond from "./Diamond.svelte";

  // Barre d'onglets du menu de jeu (Personnage · Inventaire · … · Quêtes).
  // Clavier : flèches quand la barre a le focus, et Q / E partout ailleurs
  // (les gâchettes L / R de la référence).
  interface Tab {
    id: string;
    label: string;
    /** Losange « du nouveau ici ». */
    badge?: boolean;
  }
  interface Props {
    tabs: Tab[];
    active: string;
    onchange: (id: string) => void;
    /** Active les raccourcis globaux Q / E. */
    globalKeys?: boolean;
  }

  let { tabs, active, onchange, globalKeys = true }: Props = $props();

  const index = $derived(Math.max(0, tabs.findIndex((t) => t.id === active)));

  function step(delta: number) {
    const next = tabs[(index + delta + tabs.length) % tabs.length];
    if (next) onchange(next.id);
  }

  function onBarKey(e: KeyboardEvent) {
    if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
    else return;
    e.preventDefault();
  }

  function onWindowKey(e: KeyboardEvent) {
    if (!globalKeys || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable]")) return;
    if (e.key === "q" || e.key === "Q") step(-1);
    else if (e.key === "e" || e.key === "E") step(1);
  }
</script>

<svelte:window onkeydown={onWindowKey} />

<nav class="bar" aria-label="Menu">
  {#if globalKeys}<kbd class="trigger" aria-hidden="true">Q</kbd>{/if}
  <div class="tabs" role="tablist" tabindex="-1" onkeydown={onBarKey}>
    {#each tabs as tab (tab.id)}
      <button
        role="tab"
        class="tab"
        class:active={tab.id === active}
        aria-selected={tab.id === active}
        tabindex={tab.id === active ? 0 : -1}
        onclick={() => onchange(tab.id)}
      >
        {#if tab.badge}<span class="badge"><Diamond size={8} /></span>{/if}
        {tab.label}
      </button>
    {/each}
  </div>
  {#if globalKeys}<kbd class="trigger" aria-hidden="true">E</kbd>{/if}
</nav>

<style>
  .bar {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--lf-space-3);
    border-bottom: 1px solid var(--lf-border);
  }
  .tabs {
    min-width: 0;
    display: flex;
    gap: var(--lf-space-1);
    padding-top: 8px; /* place pour le losange (sinon rogné par overflow) */
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tab {
    position: relative;
    padding: var(--lf-space-2) var(--lf-space-4) var(--lf-space-3);
    background: none;
    border: 0;
    font-family: var(--lf-font-label);
    font-size: 1.1rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--lf-text-dim);
    cursor: pointer;
    white-space: nowrap;
    transition: color var(--lf-dur-fast) var(--lf-ease);
  }
  .tab:hover {
    color: var(--lf-text);
  }
  .tab.active {
    color: var(--lf-text);
  }
  .tab::after {
    content: "";
    position: absolute;
    left: var(--lf-space-4);
    right: var(--lf-space-4);
    bottom: -1px;
    height: 2px;
    border-radius: 2px;
    background: var(--lf-accent);
    transform: scaleX(0);
    transition: transform var(--lf-dur) var(--lf-ease-out);
  }
  .tab.active::after {
    transform: scaleX(1);
  }
  .badge {
    position: absolute;
    top: -4px;
    left: 50%;
    transform: translateX(-50%);
    line-height: 0;
  }
  .trigger {
    padding: 0.1em 0.45em;
    border: 1px solid var(--lf-border);
    border-bottom-width: 2px;
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface-raised);
    font-family: var(--lf-font-mono);
    font-size: 0.7rem;
    color: var(--lf-text-faint);
  }
</style>
