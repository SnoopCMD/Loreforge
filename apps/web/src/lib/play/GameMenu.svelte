<script lang="ts" module>
  export type MenuTab = "character" | "inventory" | "quests" | "map" | "chronicles" | "direction";
</script>

<script lang="ts">
  import Thinking from "../ui/Thinking.svelte";
  import { fade, fly } from "svelte/transition";
  import Icon, { type IconName } from "../ui/Icon.svelte";
  import { actAudioUrl, getActs, narrateAct, type ActRecord, type CodexEntry } from "../api";
  import type { Game } from "./game.svelte";
  import PlayMap from "./PlayMap.svelte";
  import { narrationHtml } from "./text";

  // Menu de jeu (R4), sur le modèle des menus de RPG : Personnage · Inventaire
  // · Quêtes · Carte · Chroniques. Il se lit par-dessus la scène, qui reste
  // en place derrière.
  let { game, tab = $bindable("quests"), onclose }: { game: Game; tab?: MenuTab; onclose: () => void } = $props();

  const TABS: Array<{ id: MenuTab; label: string; icon: IconName }> = [
    { id: "character", label: "Personnage", icon: "user" },
    { id: "inventory", label: "Inventaire", icon: "gem" },
    { id: "quests", label: "Quêtes", icon: "quest" },
    { id: "map", label: "Carte", icon: "map" },
    { id: "chronicles", label: "Chroniques", icon: "feather" },
  ];
  // Mise en scène : réservée à l'hôte, et seulement une fois la partie lancée.
  const canDirect = $derived(game.state?.status === "playing" && (game.state?.me?.role ?? "host") === "host");
  const tabs = $derived(canDirect ? [...TABS, { id: "direction" as MenuTab, label: "Mise en scène", icon: "wand" as IconName }] : TABS);

  // ── Mise en scène ──
  const direction = $derived(game.state?.direction ?? { trame: game.state?.trame ?? null, events: [] });
  let trameDraft = $state<string | null>(null);
  let eventDraft = $state("");
  let directing = $state(false);
  let directNote = $state<{ ok: boolean; text: string } | null>(null);
  const trameValue = $derived(trameDraft ?? direction.trame ?? "");
  const trameChanged = $derived(trameDraft !== null && trameDraft.trim() !== (direction.trame ?? ""));
  const pendingCount = $derived(direction.events.filter((e) => e.pending).length);

  async function direct(body: { event?: string; trame?: string | null; cancel_event?: string }, done: string) {
    directing = true;
    directNote = null;
    const error = await game.direct(body);
    directing = false;
    directNote = error ? { ok: false, text: error } : { ok: true, text: done };
    return !error;
  }
  async function addEvent(e: SubmitEvent) {
    e.preventDefault();
    if (!eventDraft.trim()) return;
    if (await direct({ event: eventDraft }, "Noté. Le MJ l'amènera dès le prochain tour, à sa façon.")) eventDraft = "";
  }
  async function saveTrame() {
    const t = (trameDraft ?? "").trim();
    if (await direct({ trame: t || null }, t ? "Fil rouge revu : le MJ s'y oriente dès le prochain tour." : "Fil rouge retiré : la partie suit le joueur.")) trameDraft = null;
  }

  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onclose();
      return;
    }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    // Onglet précédent / suivant, comme les gâchettes d'une manette.
    const step = e.key === "ArrowLeft" || e.key === "q" ? -1 : e.key === "ArrowRight" || e.key === "e" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.id === tab);
    tab = tabs[(i + step + tabs.length) % tabs.length].id;
  }

  const sameName = (a: string | null | undefined, b: string | null | undefined) =>
    Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

  function initials(name: string): string {
    const words = name.split(/[\s-]+/).filter(Boolean);
    const caps = words.filter((w) => /^\p{Lu}/u.test(w));
    const pick = caps.length >= 2 || words.length === 1 ? caps.slice(0, 2) : [words.at(-1) ?? name];
    return pick.map((w) => w[0].toUpperCase()).join("") || "?";
  }

  const field = (entry: CodexEntry | null, key: string): string => {
    const v = entry?.fields?.[key];
    return Array.isArray(v) ? v.join(" · ") : (v ?? "");
  };

  // ── Personnage ──
  const SHEET_LABELS: Record<string, string> = {
    concept: "Concept",
    temperament: "Tempérament",
    ability: "Capacité principale",
    weakness: "Faiblesse ou coût",
    hook: "Accroche",
  };
  const TIER_ORDER = ["inné", "maîtrise", "apprentissage", "découverte"];
  const character = $derived(game.state?.character ?? null);
  const sheet = $derived(
    Object.entries((character?.sheet as Record<string, unknown> | null) ?? {})
      .filter(([k, v]) => k !== "name" && typeof v === "string" && v.trim())
      .map(([k, v]) => ({
        key: k,
        label: SHEET_LABELS[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()),
        value: v as string,
      })),
  );
  const skillsByTier = $derived(
    TIER_ORDER.map((tier) => ({ tier, skills: game.skills.filter((s) => s.tier === tier) })).filter((g) => g.skills.length),
  );

  // ── Quêtes ──
  const STATUS_LABEL = { active: "En cours", done: "Accomplie", failed: "Échouée" } as const;
  const quests = $derived(
    [...game.journal.quests].sort(
      (a, b) =>
        Number(b.status === "active") - Number(a.status === "active") || b.updated_turn - a.updated_turn,
    ),
  );
  let questName = $state<string | null>(null);
  const quest = $derived(quests.find((q) => q.name === questName) ?? quests[0] ?? null);
  const questEntry = $derived(game.entry(quest?.id));

  // ── Carte ──
  const here = $derived(game.scene?.location ?? null);
  const places = $derived([...game.journal.places].sort((a, b) => b.last_turn - a.last_turn));
  const unknownPlaces = $derived(
    [...game.codex.values()].filter(
      (e) => e.kind === "location" && !game.journal.places.some((p) => p.id === e.id || sameName(p.name, e.name)),
    ).length,
  );
  const canTravel = $derived(!game.busy && !game.pendingRoll && !game.rolling && !game.talk);
  function travel(name: string) {
    onclose();
    void game.travel(name);
  }

  // ── Chroniques ──
  let acts = $state<ActRecord[] | null>(null);
  let actsError = $state<string | null>(null);
  let narrating = $state<number | null>(null);
  let listening = $state<number | null>(null);
  $effect(() => {
    if (tab !== "chronicles" || acts !== null) return;
    getActs(game.id)
      .then((a) => (acts = a))
      .catch(() => (actsError = "Les chroniques n'ont pas pu être chargées."));
  });
  async function narrate(index: number) {
    narrating = index;
    actsError = null;
    try {
      const act = await narrateAct(game.id, index);
      acts = (acts ?? []).map((a) => (a.act_index === index ? { ...a, ...act } : a));
    } catch {
      actsError = "Le récit de cet acte n'a pas pu être écrit. Réessayez.";
    } finally {
      narrating = null;
    }
  }
</script>

<svelte:window onkeydown={onkey} />

<div class="menu" role="dialog" aria-modal="true" aria-label="Menu de jeu" transition:fade={{ duration: 180 }}>
  <header class="bar">
    <nav class="tabs" aria-label="Sections du menu">
      {#each tabs as t (t.id)}
        <button type="button" class:on={tab === t.id} aria-current={tab === t.id} onclick={() => (tab = t.id)}>
          <Icon name={t.icon} size={18} />
          <span>{t.label}</span>
        </button>
      {/each}
    </nav>
    <button type="button" class="close" aria-label="Fermer le menu (Échap)" onclick={onclose}>
      <Icon name="close" size={20} />
    </button>
  </header>

  {#key tab}
    <section class="body" in:fly={{ y: 10, duration: 220 }}>
      {#if tab === "character"}
        <div class="sheet">
          <div class="who">
            <span class="portrait big"><span class="monogram">{initials(character?.name ?? "?")}</span></span>
            <div>
              <h2>{character?.name ?? "Sans personnage"}</h2>
              <div class="souffle" aria-label="Souffle : {game.souffle} sur {game.souffleMax}">
                {#each Array(game.souffleMax) as _, i (i)}<span class="orb" class:full={i < game.souffle}></span>{/each}
                <span>Souffle {game.souffle}/{game.souffleMax}</span>
              </div>
            </div>
          </div>
          {#if sheet.length}
            <dl class="fields">
              {#each sheet as f (f.key)}
                <div><dt>{f.label}</dt><dd>{f.value}</dd></div>
              {/each}
            </dl>
          {:else}
            <p class="empty">Le MJ fait vivre l'histoire sans fiche de personnage.</p>
          {/if}
        </div>
        <div class="skills">
          <h3>Compétences</h3>
          {#each skillsByTier as group (group.tier)}
            <p class="tier">{group.tier}</p>
            <ul>
              {#each group.skills as s (s.name)}
                <li><strong>{s.name}</strong>{#if s.note}<span>{s.note}</span>{/if}</li>
              {/each}
            </ul>
          {:else}
            <p class="empty">Aucune compétence acquise pour l'instant : elles naissent de ce que vous tentez.</p>
          {/each}
        </div>
      {:else if tab === "inventory"}
        {#if game.journal.items.length}
          <ul class="items">
            {#each game.journal.items as item (item.name)}
              {@const entry = game.entry(item.id)}
              <li class="item">
                <span class="thumb">
                  {#if entry?.image_url}<img src={entry.image_url} alt="" />{:else}<Icon name="gem" size={22} />{/if}
                </span>
                <div>
                  <p class="item-name">
                    {item.name}
                    {#if item.source === "sheet"}<span class="origin">depuis le départ</span>{/if}
                  </p>
                  {#if item.note}<p class="item-note">{item.note}</p>{/if}
                  {#if entry?.summary}<p class="item-lore">{entry.summary}</p>{/if}
                  {#if field(entry, "properties")}<p class="item-lore">{field(entry, "properties")}</p>{/if}
                </div>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="empty center">Votre sac est vide. Les objets notables que vous trouverez s'y rangeront.</p>
        {/if}
      {:else if tab === "quests"}
        {#if quests.length}
          <div class="split">
            <ul class="quest-list">
              {#each quests as q (q.name)}
                <li>
                  <button type="button" class:on={q === quest} class:closed={q.status !== "active"} onclick={() => (questName = q.name)}>
                    <span class="status {q.status}"></span>
                    <span>{q.name}</span>
                  </button>
                </li>
              {/each}
            </ul>
            {#if quest}
              <article class="quest">
                {#if questEntry?.image_url}<img class="quest-art" src={questEntry.image_url} alt="" />{/if}
                <p class="chip {quest.status}">{STATUS_LABEL[quest.status]}</p>
                <h2>{quest.name}</h2>
                {#if questEntry?.summary}<p class="lead">{questEntry.summary}</p>{/if}
                {#if quest.status === "active" && quest.objective}
                  <div class="objective">
                    <p class="label">Objectif</p>
                    <p>{quest.objective}</p>
                  </div>
                {/if}
                {#if quest.steps.length}
                  <p class="label">Étapes franchies</p>
                  <ul class="steps">
                    {#each quest.steps as step (step)}<li><Icon name="check" size={14} /> {step}</li>{/each}
                  </ul>
                {/if}
                {#if field(questEntry, "stakes")}<p class="label">Enjeux</p><p>{field(questEntry, "stakes")}</p>{/if}
                {#if field(questEntry, "rewards")}<p class="label">Récompenses</p><p>{field(questEntry, "rewards")}</p>{/if}
              </article>
            {/if}
          </div>
        {:else}
          <p class="empty center">Aucune quête pour l'instant. Elle s'ouvrira dès qu'un but se dessinera.</p>
        {/if}
      {:else if tab === "map"}
        {#if game.worldMap && [...game.codex.values()].some((e) => e.kind === "location" && e.map_pos)}
          <PlayMap {game} {canTravel} ontravel={travel} />
        {/if}
        <ul class="places">
          {#each places as p (p.name)}
            {@const entry = game.entry(p.id)}
            {@const isHere = sameName(p.name, here)}
            <li class="place" class:here={isHere}>
              <div class="place-art" style={entry?.image_url ? `background-image: url("${entry.image_url}")` : ""}>
                {#if isHere}<span class="pin"><Icon name="pin" size={14} /> Vous êtes ici</span>{/if}
              </div>
              <div class="place-body">
                <p class="place-name">{p.name}</p>
                {#if entry?.summary}<p class="place-note">{entry.summary}</p>{/if}
                <p class="place-meta">{p.visits > 1 ? `${p.visits} visites` : "Visité une fois"}</p>
                {#if !isHere}
                  <button type="button" disabled={!canTravel} onclick={() => travel(p.name)}>
                    <Icon name="arrow" size={15} /> Y aller
                  </button>
                {/if}
              </div>
            </li>
          {/each}
          {#each Array(Math.min(unknownPlaces, 4)) as _, i (i)}
            <li class="place fog" aria-hidden="true">
              <div class="place-art"></div>
              <div class="place-body"><p class="place-name">Lieu inconnu</p></div>
            </li>
          {/each}
        </ul>
        {#if !places.length}
          <p class="empty center">Aucun lieu visité pour l'instant.</p>
        {/if}
        {#if unknownPlaces}
          <p class="fog-note">
            {unknownPlaces} lieu{unknownPlaces > 1 ? "x" : ""} de cet univers reste{unknownPlaces > 1 ? "nt" : ""} à découvrir.
          </p>
        {/if}
        {#if game.talk}<p class="fog-note">Quittez la conversation pour voyager.</p>{/if}
      {:else if tab === "direction"}
        <div class="direction">
          <p class="lead">
            Vous tenez la plume de l'auteur : ajoutez un événement ou revoyez le fil rouge. Le MJ l'intègre au prochain tour,
            dans la fiction et sans rien effacer de ce qui a été joué.
          </p>

          <form class="direct-block" onsubmit={addEvent}>
            <h3>Faire advenir un événement</h3>
            <textarea
              bind:value={eventDraft}
              rows="3"
              maxlength="500"
              placeholder="Un orage coupe la route. Un rival vole le badge. Une lettre arrive de la capitale…"
              aria-label="Événement à faire advenir"
            ></textarea>
            <div class="direct-row">
              <span class="hint">{pendingCount >= 3 ? "Trois événements attendent déjà le MJ." : "Il s'impose au monde, pas au personnage."}</span>
              <button type="submit" class="primary" disabled={directing || !eventDraft.trim() || pendingCount >= 3}>Ajouter</button>
            </div>
          </form>

          <div class="direct-block">
            <h3>Fil rouge</h3>
            <textarea
              value={trameValue}
              oninput={(e) => (trameDraft = (e.target as HTMLTextAreaElement).value)}
              rows="3"
              maxlength="500"
              placeholder="Aucun fil rouge : la partie suit le joueur."
              aria-label="Fil rouge de la partie"
            ></textarea>
            <div class="direct-row">
              <span class="hint">L'intention qui oriente la partie, pas un script.</span>
              <button type="button" class="primary" disabled={directing || !trameChanged} onclick={saveTrame}>Enregistrer</button>
            </div>
          </div>

          {#if directNote}<p class:error={!directNote.ok} class:ok={directNote.ok} role="status">{directNote.text}</p>{/if}

          {#if direction.events.length}
            <h3>Événements</h3>
            <ul class="events">
              {#each [...direction.events].reverse() as ev (ev.id)}
                <li>
                  <span class="chip {ev.pending ? 'active' : 'done'}">{ev.pending ? "À venir" : "Introduit"}</span>
                  <span class="event-text">{ev.text}</span>
                  {#if ev.pending}
                    <button type="button" class="link" disabled={directing} onclick={() => direct({ cancel_event: ev.id }, "Événement retiré.")}>Retirer</button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {:else}
        <div class="chronicles">
          <div class="acts">
            <a class="book-link" href={`#/partie/${game.id}/livre`}>
              <Icon name="book" size={18} />
              <span><strong>Le livre de la partie</strong><small>Les chapitres romancés, à lire et à écrire</small></span>
            </a>
            <h3>Actes</h3>
            {#if actsError}<p class="error">{actsError}</p>{/if}
            {#if acts === null && !actsError}
              <Thinking text="Chargement…" />
            {:else if acts}
              {#each acts as act (act.act_index)}
                <article class="act">
                  <p class="label">Acte {act.act_index + 1}</p>
                  <h2>{act.title ?? `Acte ${act.act_index + 1}`}</h2>
                  {#if act.narrated_summary_md}
                    <div class="act-text">{@html narrationHtml(act.narrated_summary_md)}</div>
                    {#if listening === act.act_index}
                      <audio controls autoplay src={actAudioUrl(game.id, act.act_index)}></audio>
                    {:else}
                      <button type="button" class="link" onclick={() => (listening = act.act_index)}>Écouter le récit</button>
                    {/if}
                  {:else}
                    <button type="button" class="link" disabled={narrating !== null} onclick={() => narrate(act.act_index)}>
                      {narrating === act.act_index ? "Le MJ écrit le récit…" : "Écrire le récit de cet acte"}
                    </button>
                  {/if}
                </article>
              {/each}
              <article class="act current">
                <p class="label">Acte {(game.state?.act_index ?? acts.length) + 1}</p>
                <h2>En cours</h2>
              </article>
            {/if}
          </div>
          <aside class="side">
            <h3>Faits établis</h3>
            {#if game.facts.length}
              <ul class="facts">{#each game.facts as f (f)}<li>{f}</li>{/each}</ul>
            {:else}
              <p class="empty">Rien d'établi pour l'instant.</p>
            {/if}
            <h3>Rencontres</h3>
            {#if game.journal.people.length}
              <ul class="people">
                {#each game.journal.people as person (person.name)}
                  {@const entry = game.entry(person.id)}
                  <li>
                    <span class="portrait">
                      {#if entry?.image_url}<img src={entry.image_url} alt="" />{:else}<span class="monogram">{initials(person.name)}</span>{/if}
                    </span>
                    <div>
                      <p class="person-name">{person.name}</p>
                      {#if entry?.summary}<p class="person-note">{entry.summary}</p>{/if}
                    </div>
                  </li>
                {/each}
              </ul>
            {:else}
              <p class="empty">Personne pour l'instant.</p>
            {/if}
          </aside>
        </div>
      {/if}
    </section>
  {/key}
</div>

<style>
  .menu {
    position: fixed;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    background: var(--lf-bg);
    color: var(--lf-text);
  }

  /* ── Onglets ── */
  .bar {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-3) var(--lf-space-5);
    border-bottom: 1px solid var(--lf-border);
  }
  .tabs {
    display: flex;
    flex: 1;
    justify-content: center;
    gap: var(--lf-space-2);
    overflow-x: auto;
  }
  .tabs button {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    padding: 0.55rem 1rem;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--lf-text-dim);
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-sm);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    white-space: nowrap;
    cursor: pointer;
  }
  .tabs button:hover {
    color: var(--lf-text);
  }
  .tabs button.on {
    border-bottom-color: var(--lf-accent);
    color: var(--lf-accent);
  }
  .close {
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    border: 1px solid var(--lf-border);
    border-radius: 50%;
    background: var(--lf-surface);
    color: var(--lf-text);
    cursor: pointer;
  }

  .body {
    flex: 1;
    overflow-y: auto;
    width: min(1100px, 100%);
    margin: 0 auto;
    padding: var(--lf-space-6, 2rem) var(--lf-space-5);
  }

  h2 {
    margin: 0 0 var(--lf-space-2);
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-xl);
    line-height: 1.05;
    text-transform: uppercase;
  }
  h3 {
    margin: var(--lf-space-5) 0 var(--lf-space-3);
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-sm);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--lf-text-dim);
  }
  h3:first-child {
    margin-top: 0;
  }
  .label {
    margin: var(--lf-space-4) 0 var(--lf-space-1, 0.25rem);
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--lf-accent);
  }
  .empty {
    color: var(--lf-text-dim);
    font-family: var(--lf-font-story);
    font-style: italic;
  }
  .empty.center {
    margin-top: 18vh;
    text-align: center;
  }
  .error {
    color: var(--lf-danger);
  }
  p {
    margin: 0;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .portrait {
    display: grid;
    flex: none;
    place-items: center;
    width: 3rem;
    height: 3rem;
    overflow: hidden;
    border: 2px solid var(--lf-border);
    border-radius: 50%;
    background: var(--lf-surface-raised);
  }
  .portrait.big {
    width: 5rem;
    height: 5rem;
    border-color: var(--lf-accent);
  }
  .portrait img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .monogram {
    font-family: var(--lf-font-display);
    font-size: 1.1rem;
    color: var(--lf-text-dim);
  }
  .portrait.big .monogram {
    font-size: 1.8rem;
  }

  /* ── Personnage ── */
  .sheet .who {
    display: flex;
    align-items: center;
    gap: var(--lf-space-4);
    margin-bottom: var(--lf-space-5);
  }
  .souffle {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .orb {
    width: 0.8rem;
    height: 0.8rem;
    border: 1.5px solid var(--lf-danger);
    border-radius: 50%;
  }
  .orb.full {
    background: var(--lf-danger);
  }
  .souffle span:last-child {
    margin-left: var(--lf-space-2);
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: var(--lf-space-3);
    margin: 0;
  }
  .fields div {
    padding: var(--lf-space-3) var(--lf-space-4);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
  }
  .fields dt {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--lf-text-dim);
  }
  .fields dd {
    margin: var(--lf-space-1, 0.25rem) 0 0;
    font-family: var(--lf-font-story);
  }
  .tier {
    margin: var(--lf-space-3) 0 var(--lf-space-2);
    color: var(--lf-accent);
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .skills li {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--lf-space-3);
    padding: var(--lf-space-2) 0;
    border-bottom: 1px solid var(--lf-border);
  }
  .skills li span {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }

  /* ── Inventaire ── */
  .items {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: var(--lf-space-3);
  }
  .item {
    display: flex;
    gap: var(--lf-space-3);
    padding: var(--lf-space-3);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
  }
  .thumb {
    display: grid;
    flex: none;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    overflow: hidden;
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface-sunken);
    color: var(--lf-accent);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .item-name {
    font-weight: 600;
  }
  .origin {
    margin-left: var(--lf-space-2);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
    font-weight: 400;
  }
  .item-note {
    color: var(--lf-accent);
    font-size: var(--lf-text-sm);
  }
  .item-lore {
    margin-top: var(--lf-space-1, 0.25rem);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }

  /* ── Quêtes ── */
  .split {
    display: grid;
    grid-template-columns: minmax(200px, 300px) 1fr;
    gap: var(--lf-space-6, 2rem);
  }
  .quest-list button {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    width: 100%;
    padding: var(--lf-space-3);
    border: 0;
    border-left: 3px solid transparent;
    background: none;
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .quest-list button.on {
    border-left-color: var(--lf-accent);
    background: var(--lf-surface);
  }
  .quest-list button.closed {
    color: var(--lf-text-dim);
  }
  .status {
    flex: none;
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 50%;
    background: var(--lf-accent);
  }
  .status.done {
    background: var(--lf-success, #3f7d58);
  }
  .status.failed {
    background: var(--lf-text-dim);
  }
  .quest-art {
    width: 100%;
    max-height: 220px;
    margin-bottom: var(--lf-space-4);
    border-radius: var(--lf-radius-md);
    object-fit: cover;
  }
  .chip {
    display: inline-block;
    margin-bottom: var(--lf-space-2);
    padding: 0.15rem 0.6rem;
    border-radius: var(--lf-radius-pill);
    background: var(--lf-accent-soft);
    color: var(--lf-accent);
    font-size: var(--lf-text-xs);
    font-weight: 600;
  }
  .chip.done {
    background: color-mix(in srgb, var(--lf-success, #3f7d58) 18%, transparent);
    color: var(--lf-success, #3f7d58);
  }
  .chip.failed {
    background: var(--lf-surface-sunken);
    color: var(--lf-text-dim);
  }
  .lead {
    font-family: var(--lf-font-story);
    color: var(--lf-text-dim);
  }
  .objective {
    margin-top: var(--lf-space-4);
    padding: var(--lf-space-3) var(--lf-space-4);
    border-left: 3px solid var(--lf-accent);
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface);
    font-family: var(--lf-font-story);
    font-size: 1.1rem;
  }
  .objective .label {
    margin-top: 0;
  }
  .steps li {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    padding: 0.2rem 0;
    color: var(--lf-text-dim);
  }

  /* ── Carte ── */
  .places {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: var(--lf-space-4);
  }
  .place {
    overflow: hidden;
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
  }
  .place.here {
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 3px var(--lf-accent-soft);
  }
  .place-art {
    position: relative;
    height: 110px;
    background:
      radial-gradient(120% 90% at 30% 20%, var(--lf-accent-soft), transparent 60%),
      var(--lf-surface-sunken);
    background-size: cover;
    background-position: center;
  }
  .pin {
    position: absolute;
    left: var(--lf-space-2);
    bottom: var(--lf-space-2);
    display: flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.15rem 0.55rem;
    border-radius: var(--lf-radius-pill);
    background: var(--lf-accent);
    color: var(--lf-on-accent, #fff);
    font-size: var(--lf-text-xs);
    font-weight: 600;
  }
  .place-body {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-1, 0.25rem);
    padding: var(--lf-space-3) var(--lf-space-4) var(--lf-space-4);
  }
  .place-name {
    font-family: var(--lf-font-display);
    font-size: 1.15rem;
    text-transform: uppercase;
  }
  .place-note {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .place-meta {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
  }
  .place-body button {
    align-self: flex-start;
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin-top: var(--lf-space-2);
    padding: 0.4rem 0.9rem;
    border: 1px solid var(--lf-accent);
    border-radius: var(--lf-radius-pill);
    background: transparent;
    color: var(--lf-accent);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .place-body button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .place.fog {
    border-style: dashed;
    opacity: 0.55;
  }
  .place.fog .place-art {
    background: repeating-linear-gradient(135deg, var(--lf-surface-sunken) 0 10px, transparent 10px 20px);
    filter: blur(1px);
  }
  .place.fog .place-name {
    color: var(--lf-text-dim);
  }
  .fog-note {
    margin-top: var(--lf-space-4);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    text-align: center;
  }

  /* ── Chroniques ── */
  .book-link {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    margin-bottom: var(--lf-space-5);
    padding: var(--lf-space-3) var(--lf-space-4);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    color: inherit;
    text-decoration: none;
  }
  .book-link:hover {
    border-color: var(--lf-accent);
  }
  .book-link span {
    display: grid;
  }
  .book-link small {
    color: var(--lf-text-dim);
  }
  .chronicles {
    display: grid;
    grid-template-columns: 1fr minmax(240px, 320px);
    gap: var(--lf-space-6, 2rem);
  }
  .act {
    padding: var(--lf-space-4) 0;
    border-bottom: 1px solid var(--lf-border);
  }
  .act .label {
    margin-top: 0;
  }
  .act.current h2 {
    color: var(--lf-text-dim);
  }
  .act-text {
    font-family: var(--lf-font-story);
    line-height: 1.6;
  }
  .act-text :global(p) {
    margin: 0 0 var(--lf-space-3);
  }
  .act audio {
    width: 100%;
    margin-top: var(--lf-space-2);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-accent);
    font: inherit;
    font-size: var(--lf-text-sm);
    text-decoration: underline;
    cursor: pointer;
  }
  .link:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .facts li {
    padding: var(--lf-space-2) 0;
    border-bottom: 1px solid var(--lf-border);
    font-family: var(--lf-font-story);
    font-size: var(--lf-text-sm);
  }
  .people li {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-2) 0;
  }
  .person-name {
    font-weight: 600;
  }
  .direction {
    display: grid;
    gap: var(--lf-space-4);
    max-width: 44rem;
    margin: 0 auto;
  }
  .direct-block {
    display: grid;
    gap: var(--lf-space-2);
  }
  .direct-block h3 {
    margin: 0;
  }
  .direction textarea {
    width: 100%;
    padding: var(--lf-space-3);
    border: 1px solid var(--lf-border-strong);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: var(--lf-text);
    font: inherit;
    font-family: var(--lf-font-story);
    line-height: 1.45;
    resize: vertical;
  }
  .direct-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-3);
  }
  .hint {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
  }
  .primary {
    padding: var(--lf-space-2) var(--lf-space-4);
    border: 0;
    border-radius: var(--lf-radius-md);
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  .primary:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .ok {
    color: var(--lf-success, #3f7d58);
  }
  .events {
    display: grid;
    gap: var(--lf-space-2);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .events li {
    display: flex;
    align-items: baseline;
    gap: var(--lf-space-3);
  }
  .event-text {
    flex: 1;
    font-family: var(--lf-font-story);
  }
  .person-note {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
  }

  @media (max-width: 900px) {
    .bar {
      padding: var(--lf-space-2) var(--lf-space-3);
    }
    .tabs {
      justify-content: flex-start;
    }
    .tabs button span {
      display: none;
    }
    .tabs button.on span {
      display: inline;
    }
    .body {
      padding: var(--lf-space-5) var(--lf-space-4);
    }
    .split,
    .chronicles {
      grid-template-columns: 1fr;
    }
  }
</style>
