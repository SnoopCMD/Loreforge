<script lang="ts">
  import Thinking from "../ui/Thinking.svelte";
  import { onMount } from "svelte";
  import { fade } from "svelte/transition";
  import {
    ApiError,
    generateOverviewText,
    getOverview,
    type CodexEntry,
    type CodexKindSpec,
    type Moodboard,
    type OverviewData,
    type Palette,
    type WorldMap,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import CoverArt from "../ui/CoverArt.svelte";
  import Icon from "../ui/Icon.svelte";
  import { KIND_LOOK } from "./kinds";
  import { mdHtml } from "./md";

  // Vue d'ensemble (R5) : la page d'accueil de l'univers dans l'atelier. En
  // tête, la synthèse rédigée par l'IA (accroche, présentation, parties
  // choisies pour CET univers, pistes ouvertes) ; dessous, ce que le codex,
  // la carte, la galerie et les parties disent déjà, sans IA. Chaque bloc
  // n'apparaît que s'il a quelque chose à montrer.
  let {
    bibleId,
    title,
    entries,
    kinds,
    map,
    boards,
    theme,
    pending,
    onselect,
    onview,
    onwrite,
  }: {
    bibleId: string;
    title: string;
    entries: CodexEntry[];
    kinds: CodexKindSpec[];
    map: WorldMap | null;
    boards: Moodboard[];
    theme: Palette | null;
    /** Éléments en attente dans « À faire ». */
    pending: number;
    onselect: (entryId: string) => void;
    onview: (view: "cards" | "plots" | "map" | "gallery" | "inbox") => void;
    onwrite: (opts?: { thread?: string; text?: string }) => void;
  } = $props();

  let data = $state<OverviewData | null>(null);
  let writing = $state(false);
  let error = $state<string | null>(null);

  const canon = $derived(entries.filter((e) => e.status === "canon"));
  const byName = $derived(new Map(canon.map((e) => [e.name, e])));

  async function write() {
    writing = true;
    error = null;
    try {
      const overview = await generateOverviewText(bibleId);
      if (data) data = { ...data, overview, stale: false };
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La vue d'ensemble n'a pas pu être rédigée.";
    } finally {
      writing = false;
    }
  }

  onMount(async () => {
    try {
      data = await getOverview(bibleId);
      // Première visite d'un univers qui a du contenu : la synthèse s'écrit
      // d'elle-même, une fois ; ensuite, seulement à la demande.
      if (!data.overview && canon.length) void write();
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La vue d'ensemble est indisponible.";
    }
  });

  // ── Blocs calculés ──
  const counts = $derived(
    kinds
      .map((k) => ({ k, n: canon.filter((e) => e.kind === k.kind).length }))
      .filter((x) => x.n > 0),
  );
  const avg = $derived(canon.length ? Math.round((canon.reduce((s, e) => s + e.completeness, 0) / canon.length) * 100) : 0);
  const rank = (e: CodexEntry) => (e.image_url ? 1 : 0) + e.completeness;
  const figures = $derived(
    canon
      .filter((e) => e.kind === "character")
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 8),
  );
  const places = $derived(
    canon
      .filter((e) => e.kind === "location")
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 6),
  );
  const factions = $derived(canon.filter((e) => e.kind === "faction").slice(0, 6));
  const quests = $derived(canon.filter((e) => e.kind === "quest").slice(0, 5));
  const boardImages = $derived(boards.flatMap((b) => b.images).slice(0, 7));
  const mood = $derived(boards.find((b) => b.analysis_md)?.analysis_md ?? null);
  const cover = $derived(map?.image_url ?? boardImages[0]?.url ?? null);

  const dayFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const shortFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });
  const FORMAT: Record<string, string> = { oneshot: "One-shot", mini: "Mini-campagne", campaign: "Campagne" };

  /** Première phrase utile d'un résumé de partie, sans le balisage. */
  function excerpt(md: string | null): string {
    if (!md) return "";
    const text = md
      .replace(/^#+ .*$/gm, "")
      .replace(/[*_`>]/g, "")
      .replace(/^\s*[-•] /gm, "")
      .replace(/\s+/g, " ")
      .trim();
    return text.length > 220 ? `${text.slice(0, 220).replace(/\s\S*$/, "")}…` : text;
  }
  const swatches = ["void", "nebula", "line", "arcane", "spirit", "ember", "parchment_dim", "parchment"] as const;
</script>

<div class="overview">
  <!-- En-tête : l'accroche et la présentation, sur la carte ou une image de référence. -->
  <section class="hero" class:has-cover={!!cover}>
    <div class="hero-art" aria-hidden="true">
      {#if cover}<img src={cover} alt="" />{:else}<CoverArt seed={bibleId} tone="ink" />{/if}
    </div>
    <div class="hero-text">
      <p class="eyebrow">Vue d'ensemble</p>
      <h2>{title}</h2>
      {#if data?.overview}
        <p class="tagline" in:fade={{ duration: 200 }}>{data.overview.tagline}</p>
      {:else if writing}
        <p class="tagline ghost">L'univers se raconte…</p>
      {/if}
      {#if theme}
        <span class="palette" title="Thème de l'univers : {theme.name}">
          {#each swatches as k (k)}<span style="background: {theme.colors[k]}"></span>{/each}
        </span>
      {/if}
    </div>
  </section>

  <div class="stats">
    {#each counts as c (c.k.kind)}
      <button class="stat" style="--tint: {KIND_LOOK[c.k.kind].tint}" onclick={() => onview("cards")}>
        <Icon name={KIND_LOOK[c.k.kind].icon} size={15} />
        <strong>{c.n}</strong>
        {c.n > 1 ? c.k.plural.toLowerCase() : c.k.label.toLowerCase()}
      </button>
    {/each}
    {#if canon.length}<span class="stat plain">fiches remplies à <strong>{avg} %</strong></span>{/if}
    {#if data?.sessions_count}
      <span class="stat plain"><Icon name="play" size={14} /> <strong>{data.sessions_count}</strong> partie{data.sessions_count > 1 ? "s" : ""}</span>
    {/if}
    {#if pending}
      <button class="stat todo" onclick={() => onview("inbox")}><Icon name="flag" size={14} /> <strong>{pending}</strong> à trancher</button>
    {/if}
  </div>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <!-- La lecture : rédigée par l'IA. -->
  {#if data?.overview}
    {@const o = data.overview}
    <section class="reading" in:fade={{ duration: 250 }}>
      <p class="pitch">{o.pitch}</p>
      <div class="parts">
        {#each o.parts as part, i (i)}
          <article class="part">
            <h3><Icon name={part.icon} size={18} /> {part.title}</h3>
            <div class="prose">{@html mdHtml(part.body_md)}</div>
            {#if part.entries.length}
              <div class="chips">
                {#each part.entries as name (name)}
                  {@const e = byName.get(name)}
                  {#if e}
                    <button class="entity" style="--tint: {KIND_LOOK[e.kind].tint}" onclick={() => onselect(e.id)}>
                      {#if e.image_url}<img src={e.image_url} alt="" />{:else}<Icon name={KIND_LOOK[e.kind].icon} size={13} />{/if}
                      {e.name}
                    </button>
                  {/if}
                {/each}
              </div>
            {/if}
          </article>
        {/each}
      </div>
      {#if o.threads.length}
        <aside class="threads">
          <h3><Icon name="bulb" size={18} /> Pistes ouvertes</h3>
          <ul>
            {#each o.threads as t (t)}
              <li>
                <span>{t}</span>
                <button class="talk" onclick={() => onwrite({ text: `J'aimerais creuser cette piste : ${t}` })} title="En parler en session d'écriture">
                  <Icon name="feather" size={14} /> Creuser
                </button>
              </li>
            {/each}
          </ul>
        </aside>
      {/if}
      <p class="made">
        Synthèse rédigée le {dayFmt.format(o.generated_at)}.
        {#if data.stale}<strong>L'univers a changé depuis.</strong>{/if}
        <button class="link" onclick={write} disabled={writing}>{writing ? "Rédaction…" : "Mettre à jour"}</button>
      </p>
    </section>
  {:else if data && !writing}
    <section class="invite">
      <Icon name="feather" size={26} />
      <p>
        {canon.length
          ? "Une synthèse de l'univers, à lire et relire avant de plonger dans les fiches."
          : "Ajoutez des fiches ou extrayez-les de la bible : la vue d'ensemble se rédigera à partir d'elles."}
      </p>
      {#if canon.length}<Button onclick={write}><Icon name="sparkle" size={16} /> Rédiger la vue d'ensemble</Button>{/if}
    </section>
  {:else if writing || !data}
    <section class="reading skeleton" aria-busy="true">
      <Thinking text={writing ? "Lecture de la bible et des fiches… une trentaine de secondes." : "Chargement…"} />
      <div class="parts">
        {#each [0, 1, 2] as i (i)}<div class="part ghost-card"></div>{/each}
      </div>
    </section>
  {/if}

  <!-- Ce que l'atelier sait déjà, sans IA. -->
  {#if figures.length}
    <section class="block">
      <header><h3><Icon name="users" size={18} /> Figures</h3><button class="link" onclick={() => onview("cards")}>Toutes les fiches</button></header>
      <div class="figures">
        {#each figures as f (f.id)}
          <button class="figure" onclick={() => onselect(f.id)}>
            <span class="portrait" style="--tint: {KIND_LOOK.character.tint}">
              {#if f.image_url}<img src={f.image_url} alt="" />{:else}<Icon name="user" size={26} />{/if}
            </span>
            <strong>{f.name}</strong>
            {#if f.fields.role}<span class="role">{f.fields.role}</span>{:else if f.summary}<span class="role">{f.summary}</span>{/if}
          </button>
        {/each}
      </div>
    </section>
  {/if}

  {#if places.length || map}
    <section class="block">
      <header><h3><Icon name="map" size={18} /> Lieux</h3>{#if map}<button class="link" onclick={() => onview("map")}>Ouvrir la carte</button>{/if}</header>
      <div class="places" class:with-map={!!map}>
        {#if map}
          <button class="map-thumb" onclick={() => onview("map")} aria-label="Ouvrir la carte">
            <img src={map.image_url} alt="" />
          </button>
        {/if}
        <ul>
          {#each places as p (p.id)}
            <li>
              <button onclick={() => onselect(p.id)}>
                <span class="thumb" style="--tint: {KIND_LOOK.location.tint}">
                  {#if p.image_url}<img src={p.image_url} alt="" />{:else}<Icon name="pin" size={16} />{/if}
                </span>
                <span class="place-text"><strong>{p.name}</strong>{#if p.summary}<span>{p.summary}</span>{/if}</span>
              </button>
            </li>
          {/each}
        </ul>
      </div>
    </section>
  {/if}

  {#if factions.length || quests.length}
    <div class="duo">
      {#if factions.length}
        <section class="block">
          <header><h3><Icon name="flag" size={18} /> Factions</h3></header>
          <ul class="list">
            {#each factions as f (f.id)}
              <li><button onclick={() => onselect(f.id)}><strong>{f.name}</strong>{#if f.summary} — {f.summary}{/if}</button></li>
            {/each}
          </ul>
        </section>
      {/if}
      {#if quests.length}
        <section class="block">
          <header><h3><Icon name="quest" size={18} /> Trames</h3><button class="link" onclick={() => onview("plots")}>Toutes les trames</button></header>
          <ul class="list">
            {#each quests as q (q.id)}
              <li><button onclick={() => onselect(q.id)}><strong>{q.name}</strong>{#if q.summary} — {q.summary}{/if}</button></li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}

  {#if boardImages.length}
    <section class="block">
      <header><h3><Icon name="palette" size={18} /> Inspiration</h3><button class="link" onclick={() => onview("gallery")}>Galerie</button></header>
      <button class="mosaic" onclick={() => onview("gallery")} aria-label="Ouvrir la galerie">
        {#each boardImages as img (img.id)}<img src={img.url} alt={img.caption ?? ""} loading="lazy" />{/each}
      </button>
      {#if mood}<div class="prose mood">{@html mdHtml(mood.split(/\n{2,}/)[0])}</div>{/if}
    </section>
  {/if}

  <div class="duo">
    {#if data?.sessions.length}
      <section class="block">
        <header><h3><Icon name="play" size={18} /> Dernières parties</h3></header>
        <ul class="sessions">
          {#each data.sessions as s (s.id)}
            <li>
              <p class="s-head">
                <strong>{s.character_name ?? "Partie"}</strong>
                <span>{FORMAT[s.format] ?? s.format} · {shortFmt.format(s.created_at)}{#if s.status !== "finished"} · en cours{/if}</span>
              </p>
              {#if excerpt(s.summary)}<p class="s-sum">{excerpt(s.summary)}</p>{/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    <section class="block">
      <header>
        <h3><Icon name="feather" size={18} /> Écriture</h3>
        <button class="link" onclick={() => onwrite()}>Nouvelle session</button>
      </header>
      {#if data?.writing.length}
        <ul class="list">
          {#each data.writing as w (w.id)}
            <li>
              <button onclick={() => onwrite({ thread: w.id })}>
                <strong>{w.title}</strong> <span class="muted">· {shortFmt.format(w.updated_at)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="muted">Un partenaire d'écriture pour creuser vos idées, puis les verser dans la bible.</p>
      {/if}
    </section>
  </div>
</div>

<style>
  .overview {
    display: grid;
    gap: var(--lf-space-5, 28px);
  }
  .hero {
    position: relative;
    min-height: 220px;
    display: grid;
    align-items: end;
    overflow: hidden;
    border-radius: var(--lf-radius-xl, 20px);
    background: var(--lf-ink);
    color: var(--lf-on-ink, #f4efe6);
  }
  .hero-art {
    position: absolute;
    inset: 0;
  }
  .hero-art img,
  .hero-art :global(svg) {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .hero.has-cover .hero-art img {
    filter: saturate(0.85);
  }
  .hero::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, transparent 15%, rgb(16 14 12 / 0.82) 100%);
  }
  .hero-text {
    position: relative;
    z-index: 1;
    display: grid;
    gap: 6px;
    padding: var(--lf-space-6, 32px);
    max-width: 70ch;
  }
  .eyebrow {
    margin: 0;
    font-size: var(--lf-text-xs);
    letter-spacing: 0.12em;
    text-transform: uppercase;
    opacity: 0.75;
  }
  .hero h2 {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: clamp(1.8rem, 4vw, 2.8rem);
    line-height: 1.05;
  }
  .tagline {
    margin: 0;
    font-family: var(--lf-font-serif, Georgia, serif);
    font-size: var(--lf-text-lg);
    font-style: italic;
    line-height: 1.4;
  }
  .tagline.ghost {
    opacity: 0.6;
    animation: pulse 1.4s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }
  .palette {
    display: inline-flex;
    width: max-content;
    margin-top: 6px;
    border-radius: 4px;
    overflow: hidden;
    box-shadow: 0 0 0 1px rgb(255 255 255 / 0.25);
  }
  .palette span {
    width: 14px;
    height: 10px;
  }
  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .stat {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 12px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .stat :global(svg) {
    color: var(--tint, currentColor);
  }
  .stat strong {
    color: var(--lf-text);
  }
  .stat.plain {
    cursor: default;
    background: none;
  }
  .stat.todo {
    border-color: var(--lf-accent);
    color: var(--lf-accent);
  }
  .error {
    margin: 0;
    color: var(--lf-danger, #b3261e);
    font-size: var(--lf-text-sm);
  }
  .reading {
    display: grid;
    gap: var(--lf-space-4);
  }
  .pitch {
    margin: 0;
    max-width: 70ch;
    font-family: var(--lf-font-serif, Georgia, serif);
    font-size: 1.12rem;
    line-height: 1.7;
  }
  .parts {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: var(--lf-space-3);
  }
  .part {
    display: grid;
    align-content: start;
    gap: 10px;
    padding: var(--lf-space-4);
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
  }
  .part h3,
  .threads h3,
  .block h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .part h3 :global(svg),
  .block h3 :global(svg),
  .threads h3 :global(svg) {
    color: var(--lf-accent);
  }
  .prose {
    font-family: var(--lf-font-serif, Georgia, serif);
    line-height: 1.65;
  }
  .prose :global(p),
  .prose :global(ul),
  .prose :global(ol) {
    margin: 0 0 0.6em;
  }
  .prose :global(:last-child) {
    margin-bottom: 0;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .entity {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 10px 2px 3px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--tint) 45%, transparent);
    background: color-mix(in srgb, var(--tint) 10%, transparent);
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .entity :global(svg) {
    margin-left: 5px;
    color: var(--tint);
  }
  .entity img {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    object-fit: cover;
  }
  .threads {
    padding: var(--lf-space-4);
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px dashed var(--lf-border);
  }
  .threads ul {
    display: grid;
    gap: 8px;
    margin: 10px 0 0;
    padding: 0;
    list-style: none;
  }
  .threads li {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--lf-space-3);
    line-height: 1.5;
  }
  .talk {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 10px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .talk:hover {
    color: var(--lf-text);
    border-color: var(--lf-accent);
  }
  .made {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
  }
  .made strong {
    color: var(--lf-accent);
    font-weight: 600;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    text-decoration: underline;
    cursor: pointer;
  }
  .made .link {
    font-size: inherit;
  }
  .invite {
    display: grid;
    justify-items: center;
    gap: 10px;
    padding: var(--lf-space-6, 32px);
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px dashed var(--lf-border);
    color: var(--lf-text-dim);
    text-align: center;
  }
  .invite p {
    margin: 0;
    max-width: 50ch;
  }
  .muted {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .ghost-card {
    min-height: 160px;
    background: linear-gradient(90deg, var(--lf-surface), var(--lf-bg), var(--lf-surface));
    background-size: 200% 100%;
    animation: shimmer 1.6s linear infinite;
  }
  @keyframes shimmer {
    to {
      background-position: -200% 0;
    }
  }
  .block {
    display: grid;
    gap: var(--lf-space-3);
  }
  .block > header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
  }
  .figures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
    gap: var(--lf-space-3);
  }
  .figure {
    display: grid;
    justify-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text);
    font: inherit;
    text-align: center;
    cursor: pointer;
  }
  .portrait {
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 3 / 4;
    margin-bottom: 4px;
    overflow: hidden;
    border-radius: var(--lf-radius-md, 12px);
    background: color-mix(in oklab, var(--tint), var(--lf-ink) 70%);
    color: color-mix(in oklab, var(--tint), white 45%);
    transition: transform 0.2s;
  }
  .figure:hover .portrait {
    transform: translateY(-2px);
  }
  .portrait img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .role {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
  }
  .places {
    display: grid;
    gap: var(--lf-space-3);
  }
  .places.with-map {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
  }
  @media (max-width: 760px) {
    .places.with-map {
      grid-template-columns: 1fr;
    }
  }
  .map-thumb {
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg, 16px);
    background: none;
    cursor: pointer;
    aspect-ratio: 4 / 3;
    max-height: 300px;
  }
  .map-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .places ul,
  .list,
  .sessions {
    display: grid;
    align-content: start;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .places li button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px;
    border: 0;
    border-radius: 10px;
    background: none;
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .places li button:hover,
  .list button:hover {
    background: var(--lf-surface);
  }
  .thumb {
    flex: none;
    display: grid;
    place-items: center;
    width: 52px;
    height: 40px;
    overflow: hidden;
    border-radius: 8px;
    background: color-mix(in oklab, var(--tint), var(--lf-ink) 70%);
    color: color-mix(in oklab, var(--tint), white 45%);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .place-text {
    display: grid;
    min-width: 0;
  }
  .place-text span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .duo {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: var(--lf-space-5, 28px);
  }
  .list button {
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    text-align: left;
    cursor: pointer;
  }
  .list strong {
    color: var(--lf-text);
  }
  .mosaic {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    grid-auto-rows: 90px;
    gap: 4px;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: var(--lf-radius-lg, 16px);
    background: none;
    cursor: pointer;
  }
  .mosaic img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .mosaic img:first-child {
    grid-row: span 2;
    grid-column: span 2;
  }
  .mood {
    max-width: 70ch;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .sessions li {
    padding: 8px 0;
    border-bottom: 1px solid var(--lf-border);
  }
  .sessions li:last-child {
    border-bottom: 0;
  }
  .s-head {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: baseline;
    margin: 0;
  }
  .s-head span {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
  }
  .s-sum {
    margin: 4px 0 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    line-height: 1.5;
  }
</style>
