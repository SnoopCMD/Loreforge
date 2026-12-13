<script lang="ts">
  import type { Snippet } from "svelte";
  import type { BibleCard } from "../api";
  import { BIBLE_STATUS, relativeTime } from "../format";
  import CoverArt from "./CoverArt.svelte";
  import RichnessRing from "./RichnessRing.svelte";
  import StatusChip from "./StatusChip.svelte";

  // Carte d'univers : couverture (image de référence de l'auteur, sinon
  // courbes de niveau générées), titre, état, richesse. `footer` accueille
  // les actions (bibliothèque) ; sans lui, toute la carte est un lien.
  interface Props {
    bible: BibleCard;
    href: string;
    footer?: Snippet;
    highlight?: boolean;
  }

  let { bible, href, footer, highlight = false }: Props = $props();
  let imageFailed = $state(false);
</script>

<article class="card" class:highlight>
  <div class="cover">
    {#if bible.cover_url && !imageFailed}
      <img src={bible.cover_url} alt="" loading="lazy" onerror={() => (imageFailed = true)} />
    {:else}
      <CoverArt seed={bible.id} tone="ink" />
    {/if}
    <span class="status">
      <StatusChip
        label={BIBLE_STATUS[bible.status] ?? bible.status}
        tone={bible.status === "analyzing" ? "live" : bible.richness ? "accent" : "dim"}
      />
    </span>
    <div class="caption">
      <h3><a {href}>{bible.title}</a></h3>
      <p class="meta">Univers · modifié {relativeTime(bible.updated_at)}</p>
    </div>
    <span class="ring"><RichnessRing value={bible.richness?.global ?? null} size={40} /></span>
  </div>
  {#if footer}<div class="footer">{@render footer()}</div>{/if}
</article>

<style>
  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    box-shadow: var(--lf-shadow-sm);
    transition:
      transform var(--lf-dur) var(--lf-ease-out),
      box-shadow var(--lf-dur) var(--lf-ease-out),
      border-color var(--lf-dur) var(--lf-ease);
  }
  .card:hover {
    transform: translateY(-3px);
    box-shadow: var(--lf-shadow);
  }
  .highlight {
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 3px var(--lf-accent-soft), var(--lf-shadow);
  }
  .cover {
    position: relative;
    aspect-ratio: 4 / 3;
    overflow: hidden;
    background: var(--lf-ink);
  }
  .cover img,
  .cover :global(svg.cover) {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 900ms var(--lf-ease-out);
  }
  .card:hover .cover img,
  .card:hover .cover :global(svg.cover) {
    transform: scale(1.05);
  }
  /* Voile d'encre en pied d'image, pour poser le titre dessus. */
  .cover::after {
    content: "";
    position: absolute;
    inset: 35% 0 0;
    background: linear-gradient(to bottom, transparent, rgb(23 21 18 / 0.55) 45%, rgb(23 21 18 / 0.9));
    pointer-events: none;
  }
  .status {
    position: absolute;
    z-index: 1;
    top: var(--lf-space-3);
    left: var(--lf-space-3);
  }
  .caption {
    position: absolute;
    z-index: 1;
    left: var(--lf-space-5);
    right: 4.5rem;
    bottom: var(--lf-space-4);
    color: var(--lf-on-ink);
  }
  .ring {
    position: absolute;
    z-index: 1;
    right: var(--lf-space-4);
    bottom: var(--lf-space-4);
    color: var(--lf-on-ink);
    --lf-border: rgb(238 232 221 / 0.25);
    --lf-live: #7fc4bd;
  }
  h3 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: 1.85rem;
    line-height: 1.02;
    overflow-wrap: anywhere;
  }
  h3 a {
    text-decoration: none;
  }
  /* Toute la carte est cliquable via le titre. */
  h3 a::after {
    content: "";
    position: absolute;
    inset: -100vh -100vw;
  }
  .meta {
    margin-top: 4px;
    font-size: var(--lf-text-xs);
    color: var(--lf-on-ink-dim);
  }
  .footer {
    position: relative;
    z-index: 2;
    padding: var(--lf-space-3) var(--lf-space-4);
  }
</style>
