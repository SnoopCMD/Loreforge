<script lang="ts">
  import Thinking from "../lib/ui/Thinking.svelte";
  import { fly } from "svelte/transition";
  import {
    ApiError,
    createSession,
    getBible,
    getCodex,
    getOverview,
    listBibles,
    listCharacters,
    type Overview,
    type CodexEntry,
    type CharacterCard,
    type SessionFormat,
  } from "../lib/api";
  import { go } from "../lib/router.svelte";
  import Creator from "../lib/play/Creator.svelte";
  import { sheetRows } from "../lib/sheet";
  import Button from "../lib/ui/Button.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";

  // Lancer une partie solo dans un univers : un personnage (ou aucun), un
  // format, et c'est parti. Un nouveau personnage se crée ici même
  // (questionnaire éclair ou forge complète) et se retrouve choisi.
  let { id, opening = null }: { id: string; opening?: string | null } = $props();

  // « Jouer ici » (R5) : le lieu où la partie s'ouvre, ou la trame qu'elle suit.
  let start = $state<CodexEntry | null>(null);
  let dropped = $state(false);
  const startId = $derived(dropped ? null : opening);
  $effect(() => {
    const wanted = opening;
    if (!wanted) return;
    void getCodex(id)
      .then((c) => (start = c.entries.find((e) => e.id === wanted) ?? null))
      .catch(() => {});
  });
  function dropStart() {
    dropped = true;
    history.replaceState(null, "", `#/univers/${id}/jouer`);
  }

  let title = $state("");
  let cover = $state<string | null>(null);
  let overview = $state<Overview | null>(null);
  let characters = $state<CharacterCard[] | null>(null);
  let loadError = $state<string | null>(null);
  let picked = $state<string | null>(null);
  let format = $state<SessionFormat>("oneshot");
  let launching = $state(false);
  let message = $state<string | null>(null);
  let creating = $state<"quiz" | "forge" | null>(null);
  let fresh = $state<string | null>(null);

  function created(c: CharacterCard) {
    characters = [{ ...c, mine: true }, ...(characters ?? [])];
    picked = c.id;
    fresh = c.id;
    creating = null;
  }

  // Fiche de présentation du personnage choisi.
  const chosen = $derived(characters?.find((c) => c.id === picked) ?? null);
  const concept = $derived(typeof chosen?.sheet?.concept === "string" ? chosen.sheet.concept : "");
  const rows = $derived(sheetRows(chosen?.sheet).filter((r) => r.key !== "concept"));

  async function load() {
    try {
      const [bible, list] = await Promise.all([getBible(id), listCharacters(id)]);
      title = bible.title;
      void listBibles()
        .then((list) => (cover = list.find((b) => b.id === id)?.cover_url ?? null))
        .catch(() => {});
      void getOverview(id)
        .then((o) => (overview = o.overview))
        .catch(() => {});
      characters = list;
      picked = list.find((c) => c.mine)?.id ?? list[0]?.id ?? null;
    } catch (err) {
      loadError = err instanceof ApiError && err.status === 404 ? "Cet univers est introuvable." : "Chargement impossible.";
    }
  }
  void load();

  const FORMATS: Array<{ value: SessionFormat; label: string; text: string }> = [
    { value: "oneshot", label: "Une soirée", text: "Une histoire bouclée en une séance." },
    { value: "mini", label: "Mini-campagne", text: "Quelques séances, un arc complet." },
    { value: "campaign", label: "Campagne", text: "Au long cours, actes après actes." },
  ];

  /** Deux traits de la fiche, pour reconnaître le personnage d'un coup d'œil. */
  function traits(c: CharacterCard): string {
    const sheet = c.sheet ?? {};
    return Object.values(sheet)
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .slice(0, 2)
      .join(" · ");
  }

  async function launch() {
    launching = true;
    message = null;
    try {
      const { session_id } = await createSession(id, picked, format, startId);
      go(`/partie/${session_id}`);
    } catch (err) {
      message = err instanceof ApiError ? err.message : "Lancement impossible.";
      launching = false;
    }
  }
</script>

<div class="launch">
  <a class="back" href="#/parties/nouvelle"><Icon name="arrow" size={16} /> Choisir un autre monde</a>
  <section class="world">
    {#if cover}<span class="w-cover" style="background-image: url('{cover}')"></span>{/if}
    <div>
      <Eyebrow text="Nouvelle partie" />
      <p class="w-title">{title || "…"}</p>
      {#if overview?.tagline}<p class="w-tagline">{overview.tagline}</p>{/if}
      {#if overview?.pitch}<p class="w-pitch">{overview.pitch.length > 360 ? `${overview.pitch.slice(0, 360).replace(/\s\S*$/, "")}…` : overview.pitch}</p>{/if}
      <a class="w-more" href={`#/univers/${id}`}>Ouvrir l'atelier de ce monde</a>
    </div>
  </section>
  <h1>Qui entre en scène ?</h1>
  {#if startId && start}
    <div class="start" in:fly={{ y: -6, duration: 250 }}>
      {#if start.image_url}<span class="start-art" style="background-image: url('{start.image_url}')"></span>{/if}
      <div class="start-text">
        <span class="start-label">{start.kind === "quest" ? "La partie suit la trame" : "La partie s'ouvre à"}</span>
        <strong>{start.name}</strong>
        {#if start.summary}<span class="start-sum">{start.summary}</span>{/if}
      </div>
      <button type="button" class="start-drop" onclick={dropStart} aria-label="Partir sans point de départ imposé">
        <Icon name="close" size={16} />
      </button>
    </div>
  {/if}

  {#if loadError}
    <p class="msg">{loadError}</p>
  {:else if !characters}
    <Thinking text="Les personnages se réveillent…" />
  {:else}
    <div class="characters">
      {#each characters as c, i (c.id)}
        <button
          type="button"
          class="character"
          class:on={picked === c.id}
          onclick={() => (picked = c.id)}
          in:fly={{ y: 12, duration: 300, delay: i * 40 }}
        >
          <span class="mono">{c.name.slice(0, 1)}</span>
          <span class="who">
            <strong>{c.name}</strong>
            {#if traits(c)}<span>{traits(c)}</span>{/if}
          </span>
          {#if c.is_canon}<span class="tag">Canon</span>{/if}
        </button>
      {/each}
      <button type="button" class="character" class:on={picked === null} onclick={() => (picked = null)}>
        <span class="mono">?</span>
        <span class="who">
          <strong>Sans personnage</strong>
          <span>Le MJ vous fait entrer dans l'histoire au fil du jeu.</span>
        </span>
      </button>
    </div>
    {#if chosen && !creating}
      {#key chosen.id}
        <article class="portrait" in:fly={{ y: 8, duration: 250 }}>
          <div class="p-head">
            <span class="p-mono">{chosen.name.slice(0, 1)}</span>
            <div>
              {#if fresh === chosen.id}<span class="p-new">Nouveau personnage</span>{:else if chosen.is_canon}<span class="p-new">Personnage canon</span>{/if}
              <h2 class="p-name">{chosen.name}</h2>
              {#if concept}<p class="p-concept">{concept}</p>{/if}
            </div>
          </div>
          {#if rows.length}
            <dl class="p-sheet">
              {#each rows as r (r.key)}
                <div><dt>{r.label}</dt><dd>{r.value}</dd></div>
              {/each}
            </dl>
          {/if}
          {#if chosen.skills?.length}
            <p class="p-skills">
              {#each chosen.skills as s (s.name)}<span>{s.name}</span>{/each}
            </p>
          {/if}
        </article>
      {/key}
    {/if}

    {#if creating}
      {#key creating}
        <Creator bibleId={id} mode={creating} oncreated={created} oncancel={() => (creating = null)} />
      {/key}
    {:else}
      <div class="create">
        <span>Un nouveau personnage ?</span>
        <Button variant="secondary" size="sm" onclick={() => (creating = "quiz")}>
          <Icon name="sparkle" size={14} /> Questionnaire éclair
        </Button>
        <Button variant="secondary" size="sm" onclick={() => (creating = "forge")}>
          <Icon name="feather" size={14} /> Forge complète
        </Button>
      </div>
    {/if}

    <h2>Format</h2>
    <div class="formats">
      {#each FORMATS as f (f.value)}
        <button type="button" class="format" class:on={format === f.value} onclick={() => (format = f.value)}>
          <strong>{f.label}</strong>
          <span>{f.text}</span>
        </button>
      {/each}
    </div>

    <div class="go">
      <Button loading={launching} size="lg" disabled={launching} onclick={launch}>
        <Icon name="play" size={18} />
        {launching ? "La partie se prépare…" : "Commencer"}
      </Button>
    </div>
    {#if message}<p class="msg">{message}</p>{/if}
  {/if}
</div>

<style>
  .start {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-3);
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
  }
  .start-art {
    flex: none;
    width: 56px;
    height: 56px;
    border-radius: var(--lf-radius-sm, 8px);
    background-size: cover;
    background-position: center;
  }
  .start-text {
    display: grid;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .start-label {
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .start-sum {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .start-drop {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .start-drop:hover {
    color: var(--lf-text);
    background: var(--lf-bg);
  }
  .launch {
    display: grid;
    gap: var(--lf-space-4);
    max-width: 880px;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-16);
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: var(--lf-space-2);
    justify-self: start;
    color: var(--lf-text-dim);
    font-family: var(--lf-font-label);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-decoration: none;
  }
  .world {
    display: flex;
    gap: var(--lf-space-5);
    align-items: flex-start;
    margin: var(--lf-space-2) 0 var(--lf-space-4);
  }
  .w-cover {
    flex: none;
    width: 140px;
    aspect-ratio: 3 / 4;
    border-radius: var(--lf-radius-md);
    background-size: cover;
    background-position: center;
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
  }
  .w-title {
    margin: var(--lf-space-2) 0 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-xl);
    text-transform: uppercase;
  }
  .w-tagline {
    margin: 4px 0 0;
    font-style: italic;
  }
  .w-pitch {
    margin: var(--lf-space-2) 0 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    line-height: 1.55;
    max-width: 70ch;
  }
  .w-more {
    display: inline-block;
    margin-top: var(--lf-space-2);
    font-size: var(--lf-text-sm);
    color: var(--lf-accent);
  }
  @media (max-width: 600px) {
    .w-cover {
      width: 90px;
    }
  }
  .back :global(svg) {
    transform: scaleX(-1);
  }
  h1 {
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-3xl);
    font-weight: 400;
    line-height: 1;
    text-transform: uppercase;
  }
  h2 {
    margin-top: var(--lf-space-6);
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-lg);
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .characters {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    gap: var(--lf-space-3);
    margin-top: var(--lf-space-4);
  }
  .character,
  .format {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-4);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition:
      border-color var(--lf-dur-fast) var(--lf-ease),
      box-shadow var(--lf-dur-fast) var(--lf-ease);
  }
  .character:hover,
  .format:hover {
    border-color: var(--lf-border-strong);
  }
  .on {
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 2px var(--lf-accent-soft);
  }
  .mono {
    display: grid;
    place-items: center;
    flex: none;
    width: 2.6rem;
    height: 2.6rem;
    border-radius: 50%;
    background: var(--lf-ink);
    color: var(--lf-on-ink);
    font-family: var(--lf-font-display);
    font-size: 1.2rem;
  }
  .who {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .who strong {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-lg);
    letter-spacing: 0.02em;
  }
  .who span {
    overflow: hidden;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .tag {
    margin-left: auto;
    flex: none;
    padding: 2px 8px;
    border-radius: var(--lf-radius-pill);
    background: var(--lf-live-soft);
    color: var(--lf-live);
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .portrait {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-4);
    padding: var(--lf-space-5);
    border-radius: var(--lf-radius-lg, 14px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
  }
  .p-head {
    display: flex;
    gap: var(--lf-space-4);
    align-items: center;
  }
  .p-mono {
    flex: none;
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background: var(--lf-text);
    color: var(--lf-surface);
    font-family: var(--lf-font-display);
    font-size: 2rem;
  }
  .p-new {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--lf-accent);
  }
  .p-name {
    margin: 2px 0 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-2xl, 1.8rem);
    line-height: 1.05;
    text-transform: uppercase;
  }
  .p-concept {
    margin: 4px 0 0;
    font-style: italic;
    color: var(--lf-text-dim);
  }
  .p-sheet {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
    gap: var(--lf-space-3) var(--lf-space-5);
    margin: 0;
  }
  .p-sheet dt {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--lf-text-dim);
  }
  .p-sheet dd {
    margin: 2px 0 0;
    font-size: var(--lf-text-sm);
    line-height: 1.5;
  }
  .p-skills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
  }
  .p-skills span {
    font-size: var(--lf-text-xs);
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
  }
  .create {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-2);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .formats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
    gap: var(--lf-space-3);
  }
  .format {
    display: grid;
    gap: 4px;
    align-items: start;
  }
  .format strong {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-lg);
  }
  .format span {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .go {
    margin-top: var(--lf-space-6);
  }
  .msg {
    color: var(--lf-danger);
  }
  @media (max-width: 700px) {
    .launch {
      padding: var(--lf-space-6) var(--lf-space-5) var(--lf-space-16);
    }
  }
</style>
