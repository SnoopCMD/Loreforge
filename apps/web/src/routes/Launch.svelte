<script lang="ts">
  import { fly } from "svelte/transition";
  import {
    ApiError,
    createSession,
    getBible,
    getCodex,
    listCharacters,
    type CodexEntry,
    type CharacterCard,
    type SessionFormat,
  } from "../lib/api";
  import { go } from "../lib/router.svelte";
  import Creator from "../lib/play/Creator.svelte";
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
  let characters = $state<CharacterCard[] | null>(null);
  let loadError = $state<string | null>(null);
  let picked = $state<string | null>(null);
  let format = $state<SessionFormat>("oneshot");
  let launching = $state(false);
  let message = $state<string | null>(null);
  let creating = $state<"quiz" | "forge" | null>(null);

  function created(c: CharacterCard) {
    characters = [{ ...c, mine: true }, ...(characters ?? [])];
    picked = c.id;
    creating = null;
  }

  async function load() {
    try {
      const [bible, list] = await Promise.all([getBible(id), listCharacters(id)]);
      title = bible.title;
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
  <a class="back" href={`#/univers/${id}`}><Icon name="arrow" size={16} /> {title || "Univers"}</a>
  <Eyebrow text="Nouvelle partie" />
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
    <p class="muted">Les personnages se réveillent…</p>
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
      <Button size="lg" disabled={launching} onclick={launch}>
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
  .muted {
    color: var(--lf-text-dim);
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
