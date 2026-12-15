<script lang="ts">
  import { fly } from "svelte/transition";
  import { ApiError, getOverview, listBibles, type BibleCard, type Overview } from "../lib/api";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Thinking from "../lib/ui/Thinking.svelte";
  import UniverseCard from "../lib/ui/UniverseCard.svelte";

  // Nouvelle partie, depuis « Jouer » : d'abord le monde, présenté par sa
  // couverture et la synthèse de l'atelier ; ensuite le personnage et le
  // format, sur l'écran de lancement de cet univers.
  let bibles = $state<BibleCard[] | null>(null);
  let overviews = $state<Record<string, Overview | null>>({});
  let error = $state<string | null>(null);

  async function load() {
    try {
      const list = (await listBibles()).filter((b) => b.status !== "analyzing" || b.richness);
      bibles = list;
      // Les synthèses arrivent une à une : la grille s'affiche sans les attendre.
      for (const b of list) {
        void getOverview(b.id)
          .then((o) => (overviews[b.id] = o.overview))
          .catch(() => (overviews[b.id] = null));
      }
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Impossible de charger vos univers.";
      bibles = [];
    }
  }
  void load();
</script>

<div class="new-game">
  <a class="back" href="#/parties"><Icon name="arrow" size={16} /> Parties et personnages</a>
  <Eyebrow text="Nouvelle partie" />
  <h1>Dans quel monde ?</h1>

  {#if error}<p class="error">{error}</p>{/if}

  {#if bibles === null}
    <Thinking text="Les mondes s'ouvrent…" />
  {:else if !bibles.length}
    <p class="dim">Aucun univers pour l'instant. <a href="#/bibliotheque">Importez une bible</a> pour commencer.</p>
  {:else}
    <div class="grid">
      {#each bibles as b, i (b.id)}
        {@const o = overviews[b.id]}
        <div class="world" in:fly={{ y: 12, duration: 300, delay: i * 50 }}>
          <UniverseCard bible={b} href={`#/univers/${b.id}/jouer`} />
          {#if o?.tagline}
            <p class="tagline">{o.tagline}</p>
          {:else if o === undefined}
            <p class="tagline ghost">…</p>
          {/if}
          <a class="go" href={`#/univers/${b.id}/jouer`}>Jouer dans ce monde <Icon name="arrow" size={16} /></a>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .new-game {
    max-width: 1120px;
    margin: 0 auto;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-16);
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--lf-text-dim);
    text-decoration: none;
    font-size: var(--lf-text-sm);
  }
  .back :global(svg) {
    transform: rotate(180deg);
  }
  h1 {
    margin: 0 0 var(--lf-space-4);
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-3xl, 2.4rem);
    text-transform: uppercase;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
    gap: var(--lf-space-6);
  }
  .world {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
  }
  .tagline {
    margin: 0;
    font-style: italic;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    line-height: 1.5;
  }
  .ghost {
    opacity: 0.4;
  }
  .go {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--lf-accent);
    text-decoration: none;
  }
  .dim {
    color: var(--lf-text-dim);
  }
  .error {
    color: var(--lf-danger, #b3261e);
  }
  @media (max-width: 700px) {
    .new-game {
      padding: var(--lf-space-6) var(--lf-space-4) var(--lf-space-12);
    }
  }
</style>
