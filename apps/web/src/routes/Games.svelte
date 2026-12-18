<script lang="ts">
  import Thinking from "../lib/ui/Thinking.svelte";
  import {
    ApiError,
    createSequel,
    deleteSession,
    getCharacterStory,
    listBibles,
    listCharacters,
    listSessions,
    planIntegration,
    type BibleCard,
    type CharacterCard,
    type CharacterStory,
    type EditPlan,
    type SessionCard,
  } from "../lib/api";
  import { relativeTime, SESSION_STATUS } from "../lib/format";
  import { sessionHref } from "../lib/sessions";
  import { go } from "../lib/router.svelte";
  import { sheetRows } from "../lib/sheet";
  import Button from "../lib/ui/Button.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import StatusChip from "../lib/ui/StatusChip.svelte";
  import EditReview from "../lib/codex/EditReview.svelte";
  import { mdHtml } from "../lib/codex/md";

  // « Jouer » (R5) : toutes les parties (reprendre, relire, supprimer) et les
  // personnages joués, avec leur histoire — fiche, résumés des parties, ce
  // qu'elles ont proposé au canon — et de quoi les faire entrer dans la bible.

  let sessions = $state<SessionCard[] | null>(null);
  let bibles = $state<BibleCard[]>([]);
  let characters = $state<Array<CharacterCard & { bible_id: string; bible_title: string }> | null>(null);
  let error = $state<string | null>(null);

  async function load() {
    try {
      const [s, b] = await Promise.all([listSessions(), listBibles()]);
      sessions = s;
      bibles = b;
      // Personnages des univers de l'auteur et de ceux où il a joué.
      const ids = [...new Set([...b.map((x) => x.id), ...s.map((x) => x.bible_id)])];
      const titles = new Map([...b.map((x) => [x.id, x.title] as const), ...s.map((x) => [x.bible_id, x.bible_title] as const)]);
      const lists = await Promise.all(
        ids.map((id) =>
          listCharacters(id)
            .then((cs) => cs.map((c) => ({ ...c, bible_id: id, bible_title: titles.get(id) ?? "" })))
            .catch(() => []),
        ),
      );
      characters = lists.flat();
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Impossible de charger vos parties.";
      sessions ??= [];
      characters ??= [];
    }
  }
  void load();

  const ongoing = $derived((sessions ?? []).filter((s) => s.status !== "finished"));

  // Sagas : une suite est l'épisode d'après sa partie d'origine.
  const byId = $derived(new Map((sessions ?? []).map((s) => [s.id, s])));
  function episode(s: SessionCard): number {
    let n = 1;
    let cur: SessionCard | undefined = s;
    while (cur?.sequel_of && n < 50) {
      n++;
      cur = byId.get(cur.sequel_of);
    }
    return n;
  }
  /** Une partie déjà continuée ne se propose plus en suite (sa suite existe). */
  const continued = $derived(new Set((sessions ?? []).map((s) => s.sequel_of).filter(Boolean)));

  let sequelOf = $state<string | null>(null);
  async function sequel(s: SessionCard) {
    sequelOf = s.id;
    error = null;
    try {
      const { session_id } = await createSequel(s.id);
      go(`/partie/${session_id}`);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Impossible de lancer la suite.";
      sequelOf = null;
    }
  }
  const finished = $derived((sessions ?? []).filter((s) => s.status === "finished"));
  const byUniverse = $derived(
    Object.values(
      (characters ?? []).reduce<Record<string, { title: string; list: typeof characters & object }>>((acc, c) => {
        (acc[c.bible_id] ??= { title: c.bible_title, list: [] }).list.push(c);
        return acc;
      }, {}),
    ),
  );

  // ── Suppression d'une partie (deux clics) ──
  let confirmId = $state<string | null>(null);
  let deleting = $state<string | null>(null);
  async function remove(s: SessionCard) {
    if (confirmId !== s.id) {
      confirmId = s.id;
      return;
    }
    deleting = s.id;
    try {
      await deleteSession(s.id);
      sessions = (sessions ?? []).filter((x) => x.id !== s.id);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La partie n'a pas pu être supprimée.";
    } finally {
      deleting = null;
      confirmId = null;
    }
  }

  const FORMAT: Record<string, string> = { oneshot: "One-shot", mini: "Mini-campagne", campaign: "Campagne" };

  // ── Histoire d'un personnage ──
  let openId = $state<string | null>(null);
  let story = $state<CharacterStory | null>(null);
  let storyError = $state<string | null>(null);
  let plan = $state<EditPlan | null>(null);
  let planning = $state(false);
  let notice = $state<string | null>(null);

  async function open(c: CharacterCard) {
    if (openId === c.id) {
      openId = null;
      return;
    }
    openId = c.id;
    story = null;
    plan = null;
    notice = null;
    storyError = null;
    try {
      story = await getCharacterStory(c.id);
    } catch (err) {
      storyError = err instanceof ApiError ? err.message : "Histoire introuvable.";
    }
  }

  const rowsOf = (sheet: Record<string, unknown> | null) => sheetRows(sheet).map((r) => [r.label, r.value] as const);

  const PROPOSAL: Record<string, { text: string; tone: "live" | "dim" | "accent" }> = {
    pending: { text: "À trancher", tone: "accent" },
    accepted: { text: "Acceptée", tone: "live" },
    rejected: { text: "Écartée", tone: "dim" },
  };

  /** Tout ce que l'on sait du personnage, pour l'intégration à la bible. */
  function storyText(s: CharacterStory): string {
    const sheet = rowsOf(s.character.sheet).map(([k, v]) => `- ${k} : ${v}`).join("\n");
    const skills = s.character.skills.map((k) => `- ${k.name} (${k.tier})${k.note ? ` : ${k.note}` : ""}`).join("\n");
    const games = s.games
      .filter((g) => g.summary_md?.trim())
      .map((g, i) => `### Partie ${i + 1}\n\n${g.summary_md!.trim()}`)
      .join("\n\n");
    return [
      `PERSONNAGE JOUÉ : ${s.character.name}`,
      sheet && `Fiche :\n${sheet}`,
      skills && `Compétences :\n${skills}`,
      games && `Ce qu'il a vécu en partie :\n\n${games}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  async function integrate() {
    if (!story) return;
    planning = true;
    notice = null;
    try {
      plan = await planIntegration(
        story.bible.id,
        storyText(story).slice(0, 19000),
        `Personnage créé par un joueur et joué en partie ; l'auteur veut l'établir dans la bible : son bloc « ### ${story.character.name} » dans Personnages (qui il est, caractère, capacités, histoire vécue en partie), sa fiche du codex, et les lieux, factions et personnages rencontrés qui méritent leur place. Les faits des parties sont établis ; les « fils laissés ouverts » restent des pistes.`,
      );
    } catch (err) {
      notice = err instanceof ApiError ? err.message : "Le plan n'a pas pu être préparé.";
    } finally {
      planning = false;
    }
  }
</script>

<div class="games">
  <header class="head">
    <div>
      <Eyebrow text="Jouer" tone="dim" />
      <h1>Parties et personnages</h1>
    </div>
    <Button href="#/parties/nouvelle"><Icon name="play" size={16} /> Nouvelle partie</Button>
  </header>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <section class="block">
    <h2>En cours</h2>
    {#if sessions === null}
      <Thinking text="Chargement des parties…" />
    {:else if !ongoing.length}
      <p class="dim">Aucune partie en cours. <a href="#/parties/nouvelle">Choisir un monde</a>.</p>
    {:else}
      <ul class="rows">
        {#each ongoing as s (s.id)}
          {@render row(s)}
        {/each}
      </ul>
    {/if}
  </section>

  {#if finished.length}
    <section class="block">
      <h2>Terminées</h2>
      <ul class="rows">
        {#each finished as s (s.id)}
          {@render row(s)}
        {/each}
      </ul>
    </section>
  {/if}

  <section class="block">
    <h2>Personnages</h2>
    <p class="dim">Les personnages créés pour jouer, avec ce qu'ils ont vécu. Ouvrez-en un pour relire son histoire ou le faire entrer dans la bible.</p>
    {#if characters === null}
      <Thinking text="Les personnages se réveillent…" />
    {:else if !characters.length}
      <p class="dim">Aucun personnage pour l'instant.</p>
    {:else}
      {#each byUniverse as u (u.title)}
        <h3 class="universe">{u.title}</h3>
        <ul class="chars">
          {#each u.list as c (c.id)}
            <li class:open={openId === c.id}>
              <button type="button" class="char" onclick={() => open(c)} aria-expanded={openId === c.id}>
                <span class="c-name">{c.name}</span>
                <span class="c-concept">{(c.sheet?.concept as string | undefined) ?? ""}</span>
                {#if c.is_canon}<StatusChip label="Canon" tone="live" />{/if}
              </button>
              {#if openId === c.id}
                <div class="story">
                  {#if storyError}
                    <p class="error">{storyError}</p>
                  {:else if !story}
                    <Thinking text="Son histoire se rassemble…" />
                  {:else}
                    <dl class="sheet">
                      {#each rowsOf(story.character.sheet) as [k, v] (k)}
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      {/each}
                      {#if story.character.skills.length}
                        <dt>Compétences</dt>
                        <dd>{story.character.skills.map((k) => k.name).join(" · ")}</dd>
                      {/if}
                    </dl>

                    <h4>Parties ({story.games.length})</h4>
                    {#each story.games as g, i (g.id)}
                      <details class="game" open={i === story.games.length - 1}>
                        <summary>
                          {FORMAT[g.format] ?? g.format} · {SESSION_STATUS[g.status] ?? g.status} · {relativeTime(g.finished_at ?? g.created_at)}
                        </summary>
                        {#if g.summary_md?.trim()}
                          <div class="md">{@html mdHtml(g.summary_md)}</div>
                        {:else}
                          <p class="dim">Pas encore de résumé : il s'écrit à la fin de la partie.</p>
                        {/if}
                      </details>
                    {/each}

                    {#if story.proposals.length}
                      <h4>Proposé au canon</h4>
                      <ul class="props">
                        {#each story.proposals as p (p.id)}
                          <li>
                            <StatusChip label={PROPOSAL[p.status]?.text ?? p.status} tone={PROPOSAL[p.status]?.tone ?? "dim"} />
                            <div class="md">{@html mdHtml(p.content_md.length > 600 ? `${p.content_md.slice(0, 600)}…` : p.content_md)}</div>
                          </li>
                        {/each}
                      </ul>
                      {#if story.proposals.some((p) => p.status === "pending") && story.bible.owner}
                        <p class="dim">Les propositions à trancher vous attendent dans <a href={`#/univers/${story.bible.id}/codex/a-faire`}>À faire</a>.</p>
                      {/if}
                    {/if}

                    {#if story.bible.owner}
                      <div class="to-bible">
                        {#if plan}
                          {#key plan}
                            <EditReview
                              bibleId={story.bible.id}
                              {plan}
                              applyLabel="Appliquer à la bible"
                              oncancel={() => (plan = null)}
                              ondone={(_s, n) => {
                                plan = null;
                                notice = `${n} modification${n > 1 ? "s" : ""} appliquée${n > 1 ? "s" : ""} : la bible et les fiches sont à jour.`;
                              }}
                            />
                          {/key}
                        {:else}
                          <Button loading={planning} onclick={integrate} disabled={planning}>
                            <Icon name="feather" size={15} />
                            {planning ? "Lecture de son histoire…" : "Faire entrer dans la bible"}
                          </Button>
                          <span class="dim">Bloc dans Personnages, fiche du codex, et ce qu'il a rencontré. Vous relisez tout avant.</span>
                        {/if}
                        {#if notice}<p class="notice">{notice}</p>{/if}
                      </div>
                    {/if}
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/each}
    {/if}
  </section>
</div>

{#snippet row(s: SessionCard)}
  <li class="row">
    <a class="r-main" href={sessionHref(s)}>
      <span class="r-title">{s.bible_title}{#if s.sequel_of}<span class="r-ep"> · épisode {episode(s)}</span>{/if}</span>
      <span class="r-who">{s.character_name ?? (s.role === "host" ? "Hôte" : "Joueur")}{s.mode === "table" ? " · à plusieurs" : ""}</span>
      <StatusChip label={SESSION_STATUS[s.status] ?? s.status} tone={s.status === "finished" ? "dim" : "live"} />
      <span class="r-when">{relativeTime(s.finished_at ?? s.created_at)}</span>
    </a>
    <a class="r-act" href={sessionHref(s)}>{s.status === "finished" ? "Relire" : "Reprendre"}</a>
    {#if s.status === "finished" && s.role === "host" && s.mode !== "table" && !continued.has(s.id)}
      <button type="button" class="r-sequel" disabled={sequelOf !== null} onclick={() => sequel(s)}>
        {sequelOf === s.id ? "…" : "Jouer la suite"}
      </button>
    {/if}
    {#if s.status === "playing" || s.status === "finished"}
      <a class="r-book" href={`#/partie/${s.id}/livre`} aria-label="Le livre de la partie" title="Le livre de la partie"><Icon name="book" size={16} /></a>
    {/if}
    {#if s.role === "host"}
      <button
        type="button"
        class="r-del"
        class:confirm={confirmId === s.id}
        onclick={() => remove(s)}
        onblur={() => confirmId === s.id && deleting !== s.id && (confirmId = null)}
        disabled={deleting === s.id}
        aria-label="Supprimer la partie"
      >
        {#if confirmId === s.id}{deleting === s.id ? "…" : "Supprimer définitivement ?"}{:else}<Icon name="trash" size={16} />{/if}
      </button>
    {/if}
  </li>
{/snippet}

<style>
  .games {
    max-width: 1120px;
    margin: 0 auto;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-16);
  }
  .head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--lf-space-4);
  }
  h1 {
    margin: var(--lf-space-3) 0 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-3xl, 2.4rem);
    line-height: 1.05;
    text-transform: uppercase;
  }
  .block {
    margin-top: var(--lf-space-10);
  }
  h2 {
    margin: 0 0 var(--lf-space-3);
    font-family: var(--lf-font-display);
    text-transform: uppercase;
    font-size: var(--lf-text-xl);
  }
  .dim {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .error {
    color: var(--lf-danger, #b3261e);
  }
  .rows,
  .chars,
  .props {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-2) var(--lf-space-3);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    border: 1px solid var(--lf-border);
  }
  .r-main {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1.5fr) auto auto;
    align-items: center;
    gap: var(--lf-space-3);
    color: inherit;
    text-decoration: none;
    min-width: 0;
  }
  .r-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .r-who,
  .r-when {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .r-act {
    font-weight: 600;
    color: var(--lf-accent);
    text-decoration: none;
  }
  .r-ep {
    font-weight: 400;
    color: var(--lf-text-dim);
  }
  .r-sequel {
    border: 0;
    background: transparent;
    color: var(--lf-accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    padding: 4px 6px;
    white-space: nowrap;
  }
  .r-sequel:disabled {
    opacity: 0.5;
  }
  .r-book {
    display: inline-flex;
    color: var(--lf-text-dim);
    padding: 4px 6px;
  }
  .r-book:hover {
    color: var(--lf-accent);
  }
  .r-del {
    border: 0;
    background: transparent;
    color: var(--lf-text-dim);
    cursor: pointer;
    padding: 4px 6px;
    border-radius: var(--lf-radius-sm, 6px);
    font: inherit;
    font-size: var(--lf-text-sm);
  }
  .r-del:hover,
  .r-del.confirm {
    color: #fff;
    background: var(--lf-danger, #b3261e);
  }
  .universe {
    margin: var(--lf-space-5) 0 var(--lf-space-2);
    font-size: var(--lf-text-sm);
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--lf-text-dim);
  }
  .chars > li {
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
  }
  .chars > li.open {
    border-color: var(--lf-accent);
  }
  .char {
    width: 100%;
    display: flex;
    align-items: baseline;
    gap: var(--lf-space-3);
    padding: var(--lf-space-3);
    border: 0;
    background: transparent;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .c-name {
    font-weight: 700;
    white-space: nowrap;
  }
  .c-concept {
    flex: 1;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .story {
    padding: 0 var(--lf-space-4) var(--lf-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
  }
  .sheet {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px var(--lf-space-4);
    margin: 0;
    font-size: var(--lf-text-sm);
  }
  .sheet dt {
    color: var(--lf-text-dim);
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    font-size: var(--lf-text-xs);
    letter-spacing: 0.04em;
    padding-top: 2px;
  }
  .sheet dd {
    margin: 0;
  }
  h4 {
    margin: var(--lf-space-2) 0 0;
    font-size: var(--lf-text-md);
  }
  .game summary {
    cursor: pointer;
    font-size: var(--lf-text-sm);
    font-weight: 600;
  }
  .md {
    font-size: var(--lf-text-sm);
    line-height: 1.55;
  }
  .props li {
    display: flex;
    gap: var(--lf-space-3);
    align-items: flex-start;
  }
  .to-bible {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-3);
    padding-top: var(--lf-space-3);
    border-top: 1px solid var(--lf-border);
  }
  .to-bible :global(.review) {
    width: 100%;
  }
  .notice {
    width: 100%;
    margin: 0;
    font-size: var(--lf-text-sm);
  }
  @media (max-width: 700px) {
    .games {
      padding: var(--lf-space-6) var(--lf-space-4) var(--lf-space-12);
    }
    .head {
      flex-wrap: wrap;
      align-items: flex-start;
    }
    .r-main {
      grid-template-columns: 1fr auto;
    }
    .r-who,
    .r-when {
      display: none;
    }
  }
</style>
