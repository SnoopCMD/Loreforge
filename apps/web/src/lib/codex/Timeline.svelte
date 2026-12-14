<script lang="ts">
  import Thinking from "../ui/Thinking.svelte";
  import { onMount } from "svelte";
  import { fade, slide } from "svelte/transition";
  import {
    ApiError,
    getTimeline,
    planTimeline,
    updateSection,
    type BibleSectionFull,
    type CodexEntry,
    type EditPlan,
    type Timeline,
    type TimelineEra,
    type TimelineEvent,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import EditReview from "./EditReview.svelte";
  import { matchEntries } from "./inbox";
  import { inline, mdHtml } from "./md";
  import { followRef, makeRef } from "./xref";

  // Frise chronologique (R5) : la section « Chronologie » de la bible, lue
  // comme une suite d'ères et d'événements. Toute retouche réécrit la section
  // en place (garde de conflit comprise) : la bible reste la seule source.
  let {
    bibleId,
    entries,
    onselect,
  }: {
    bibleId: string;
    entries: CodexEntry[];
    onselect: (entryId: string) => void;
  } = $props();

  let section = $state<BibleSectionFull | null>(null);
  let tl = $state<Timeline | null>(null);
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let saving = $state(false);
  let plan = $state<{ mode: "format" | "gather"; plan: EditPlan } | null>(null);
  let planning = $state<"format" | "gather" | null>(null);

  /** Formulaire ouvert : un événement existant, un nouvel événement dans un groupe, ou une ère. */
  type Form =
    | { kind: "event"; group: number; index: number; date: string; title: string; body: string }
    | { kind: "new"; group: number; date: string; title: string; body: string }
    | { kind: "era"; index: number | null; date: string; title: string };
  let form = $state<Form | null>(null);
  let confirmDelete = $state<string | null>(null);

  async function load() {
    try {
      const r = await getTimeline(bibleId);
      section = r.section;
      tl = r.timeline;
      error = null;
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La frise n'a pas pu être chargée.";
    } finally {
      loaded = true;
    }
  }
  onMount(() => void load());

  /** Groupes affichés : -1 = événements avant la première ère. */
  const groups = $derived.by(() => {
    if (!tl) return [];
    const out: Array<{ g: number; era: TimelineEra | null; events: TimelineEvent[] }> = [];
    if (tl.events.length || !tl.eras.length) out.push({ g: -1, era: null, events: tl.events });
    tl.eras.forEach((era, g) => out.push({ g, era, events: era.events }));
    return out;
  });
  const count = $derived(tl ? tl.events.length + tl.eras.reduce((n, e) => n + e.events.length, 0) : 0);
  const eventsOf = (g: number) => (g < 0 ? (tl?.events ?? []) : (tl?.eras[g]?.events ?? []));

  // ── Réécriture de la section ──

  const text = () => (section?.content_md ?? "").replace(/\r\n/g, "\n");

  async function save(next: string) {
    if (!section) return;
    saving = true;
    error = null;
    try {
      await updateSection(bibleId, section.id, { content_md: next.replace(/\n{3,}/g, "\n\n").trim(), base_updated_at: section.updated_at });
      form = null;
      confirmDelete = null;
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.code === "section_conflict") {
        error = "La chronologie a changé ailleurs entre-temps : la frise a été rechargée, refaites votre modification.";
        await load();
      } else {
        error = err instanceof ApiError ? err.message : "La chronologie n'a pas pu être enregistrée.";
      }
    } finally {
      saving = false;
    }
  }

  function line(marker: string, f: { date: string; title: string; body: string }): string {
    const date = f.date.trim();
    const title = f.title.trim();
    const head = date && title ? `${date} — ${title}` : date || title;
    const body = f.body.replace(/\s*\n\s*/g, " ").trim();
    return `${marker} **${head}**${body ? ` — ${body}` : ""}`;
  }

  /** Marqueur du prochain élément d'une liste : « - », ou le numéro suivant. */
  function nextMarker(list: TimelineEvent[]): string {
    const last = list[list.length - 1];
    if (!last) return "-";
    const n = /^(\d+)([.)])$/.exec(last.marker);
    return n ? `${Number(n[1]) + 1}${n[2]}` : last.marker;
  }

  function submit() {
    if (!form || !section || !tl) return;
    const t = text();
    if (form.kind === "event") {
      const ev = eventsOf(form.group)[form.index];
      void save(t.slice(0, ev.start) + line(ev.marker, form) + t.slice(ev.end));
    } else if (form.kind === "new") {
      const list = eventsOf(form.group);
      const item = line(nextMarker(list), form);
      if (list.length) {
        const last = list[list.length - 1];
        void save(t.slice(0, last.end) + "\n" + item + t.slice(last.end));
      } else if (form.group >= 0) {
        const era = tl.eras[form.group];
        void save(t.slice(0, era.end) + "\n\n" + item + "\n\n" + t.slice(era.end).replace(/^\n+/, ""));
      } else {
        const at = tl.eras[0]?.start ?? t.length;
        void save(t.slice(0, at).trimEnd() + "\n\n" + item + "\n\n" + t.slice(at));
      }
    } else {
      const title = form.title.trim();
      const date = form.date.trim();
      if (form.index === null) {
        const level = tl.eras[0]?.level ?? 3;
        const head = `${"#".repeat(level)} ${title}${date ? ` (${date})` : ""}`;
        const at = tl.eras.length ? tl.eras[tl.eras.length - 1].end : t.length;
        void save(t.slice(0, at).trimEnd() + "\n\n" + head + "\n\n" + t.slice(at).replace(/^\n+/, ""));
      } else {
        const era = tl.eras[form.index];
        const lineEnd = t.indexOf("\n", era.start);
        const end = lineEnd < 0 ? t.length : lineEnd;
        void save(t.slice(0, era.start) + `${"#".repeat(era.level)} ${title}${date ? ` (${date})` : ""}` + t.slice(end));
      }
    }
  }

  function remove(group: number, index: number) {
    const ev = eventsOf(group)[index];
    const t = text();
    const before = t.slice(0, ev.start);
    const after = t.slice(ev.end);
    const nb = /\n*$/.exec(before)![0].length;
    const na = /^\n*/.exec(after)![0].length;
    const glue = before.trim() && after.trim() ? "\n".repeat(Math.max(nb, na)) : "";
    void save(before.replace(/\n*$/, "") + glue + after.replace(/^\n*/, ""));
  }

  function move(group: number, index: number, delta: -1 | 1) {
    const list = eventsOf(group);
    const [a, b] = delta < 0 ? [list[index - 1], list[index]] : [list[index], list[index + 1]];
    if (!a || !b) return;
    const t = text();
    const body = (ev: TimelineEvent) => t.slice(ev.start + ev.marker.length, ev.end);
    void save(t.slice(0, a.start) + a.marker + body(b) + t.slice(a.end, b.start) + b.marker + body(a) + t.slice(b.end));
  }

  // ── IA : mise au format, dates éparses ──

  async function askPlan(mode: "format" | "gather") {
    planning = mode;
    error = null;
    try {
      plan = { mode, plan: await planTimeline(bibleId, mode) };
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La relecture a échoué.";
    } finally {
      planning = null;
    }
  }

  const goBible = (heading?: string) => section && followRef(makeRef({ section: section.title, heading }));
  const linked = (ev: { title: string; body: string }) => matchEntries(`${ev.title}\n${ev.body}`, entries).slice(0, 6);
  const key = (g: number, i: number) => `${g}:${i}`;
</script>

<div class="frise">
  {#if !loaded}
    <div class="skeleton" aria-busy="true"></div>
  {:else if !section || !tl}
    <div class="empty">
      <h2>Pas encore de chronologie</h2>
      <p>La frise lit la section « Chronologie » de la bible. Elle n'existe pas dans cet univers.</p>
      <Button loading={!!planning} onclick={() => askPlan("gather")} disabled={!!planning}>
        <Icon name="wand" size={15} /> {planning ? "Recherche…" : "La composer d'après la bible"}
      </Button>
    </div>
  {:else}
    <header class="head">
      <div>
        <h2>Frise chronologique</h2>
        <p class="sub">
          {#if tl.structured}{tl.eras.length} ère{tl.eras.length > 1 ? "s" : ""}, {count} événement{count > 1 ? "s" : ""} — lus dans la section « {section.title} ».{:else}Lue dans la section « {section.title} ».{/if}
        </p>
      </div>
      <div class="tools">
        <Button size="sm" variant="ghost" onclick={() => goBible()}><Icon name="edit" size={14} /> Ouvrir dans la bible</Button>
        {#if section.content_md.trim()}
          <Button loading={planning === "format"} size="sm" variant="secondary" onclick={() => askPlan("format")} disabled={!!planning || !!plan}>
            <Icon name="wand" size={14} /> {planning === "format" ? "Mise en forme…" : "Mettre en forme"}
          </Button>
        {/if}
        <Button loading={planning === "gather"} size="sm" variant="secondary" onclick={() => askPlan("gather")} disabled={!!planning || !!plan}>
          <Icon name="search" size={14} /> {planning === "gather" ? "Recherche…" : "Chercher les dates ailleurs"}
        </Button>
      </div>
    </header>

    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if planning}
      <Thinking text={`${planning === "format" ? "Mise au format de frise, sans rien retirer…" : "Lecture de toute la bible à la recherche d'événements situés dans le temps…"} (une trentaine de secondes)`} />
    {/if}
    {#if plan}
      <div class="plan" in:fade={{ duration: 150 }}>
        <h3>{plan.mode === "format" ? "Mise au format de frise" : "Événements trouvés ailleurs dans la bible"}</h3>
        <EditReview
          {bibleId}
          plan={plan.plan}
          applyLabel={plan.mode === "format" ? "Appliquer" : "Ajouter à la chronologie"}
          oncancel={() => (plan = null)}
          ondone={() => {
            plan = null;
            void load();
          }}
        />
      </div>
    {/if}

    {#if !tl.structured}
      <div class="prose-note">
        <p>
          {#if section.content_md.trim()}
            Cette chronologie est écrite en prose. La frise la lit dès que chaque ère a son intertitre et chaque événement sa puce :
            « Mettre en forme » le propose, avec un aperçu avant tout changement.
          {:else}
            La section « {section.title} » est vide. Ajoutez une première ère ou un événement, ou laissez l'IA relever les dates éparses dans la bible.
          {/if}
        </p>
        {#if tl.intro}<div class="md intro">{@html mdHtml(tl.intro, { baseLevel: 4 })}</div>{/if}
      </div>
    {/if}

    {#if tl.eras.length > 1}
      <nav class="strip" aria-label="Ères">
        {#each tl.eras as era, g (g)}
          <a href={`#era-${g}`} class:now={era.now} style="flex: {1 + era.events.length}" onclick={(e) => { e.preventDefault(); document.getElementById(`era-${g}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>
            <span class="t">{era.title}</span>
            {#if era.date}<span class="d">{era.date}</span>{/if}
          </a>
        {/each}
      </nav>
    {/if}

    {#if tl.structured && tl.intro}
      <div class="md intro">{@html mdHtml(tl.intro, { baseLevel: 4 })}</div>
    {/if}

    <ol class="line">
      {#each groups as grp (grp.g)}
        {#if grp.era}
          {@const era = grp.era}
          <li class="era" id={`era-${grp.g}`} class:now={era.now}>
            {#if form?.kind === "era" && form.index === grp.g}
              <form class="edit" onsubmit={(e) => { e.preventDefault(); submit(); }} transition:slide={{ duration: 150 }}>
                <input bind:value={form.title} placeholder="Nom de l'ère" aria-label="Nom de l'ère" required />
                <input bind:value={form.date} placeholder="Repère (facultatif) : 1692 – 1750, il y a mille ans…" aria-label="Repère de date" />
                <div class="row"><Button size="sm" variant="ghost" type="button" onclick={() => (form = null)}>Annuler</Button><Button size="sm" type="submit" disabled={saving || !form.title.trim()}>Enregistrer</Button></div>
              </form>
            {:else}
              <div class="era-head">
                {#if era.date}<span class="pill">{era.date}</span>{/if}
                <h3>{era.title}</h3>
                {#if era.now}<span class="nowtag">L'histoire se passe ici</span>{/if}
                <span class="grow"></span>
                <button class="icon" title="Renommer l'ère" aria-label="Renommer l'ère" onclick={() => (form = { kind: "era", index: grp.g, date: era.date ?? "", title: era.title })}><Icon name="edit" size={14} /></button>
                <button class="icon" title="Voir dans la bible" aria-label="Voir dans la bible" onclick={() => goBible(era.heading)}><Icon name="arrow" size={14} /></button>
              </div>
            {/if}
            {#if era.intro}<div class="md era-intro">{@html mdHtml(era.intro, { baseLevel: 4 })}</div>{/if}
          </li>
        {/if}
        {#each grp.events as ev, i (key(grp.g, i))}
          {@const k = key(grp.g, i)}
          <li class="event" class:now={ev.now}>
            <span class="dot" aria-hidden="true"></span>
            {#if form?.kind === "event" && form.group === grp.g && form.index === i}
              <form class="edit" onsubmit={(e) => { e.preventDefault(); submit(); }} transition:slide={{ duration: 150 }}>
                <div class="row2">
                  <input bind:value={form.date} placeholder="Date (facultative)" aria-label="Date" class="date" />
                  <input bind:value={form.title} placeholder="Événement" aria-label="Titre de l'événement" required />
                </div>
                <textarea bind:value={form.body} rows="3" placeholder="Ce qui se passe, en une ou deux phrases" aria-label="Description"></textarea>
                <div class="row"><Button size="sm" variant="ghost" type="button" onclick={() => (form = null)}>Annuler</Button><Button size="sm" type="submit" disabled={saving || !(form.title.trim() || form.date.trim())}>Enregistrer</Button></div>
              </form>
            {:else}
              <div class="card">
                <div class="card-head">
                  {#if ev.date}<span class="pill">{ev.date}</span>{/if}
                  <strong>{ev.title}</strong>
                  {#if ev.now}<span class="nowtag">Présent</span>{/if}
                  <span class="grow"></span>
                  <span class="acts">
                    <button class="icon" title="Plus tôt" aria-label="Avancer l'événement" disabled={i === 0 || saving} onclick={() => move(grp.g, i, -1)}>
                      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
                    </button>
                    <button class="icon" title="Plus tard" aria-label="Reculer l'événement" disabled={i === grp.events.length - 1 || saving} onclick={() => move(grp.g, i, 1)}>
                      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
                    </button>
                    <button class="icon" title="Modifier" aria-label="Modifier l'événement" onclick={() => (form = { kind: "event", group: grp.g, index: i, date: ev.date ?? "", title: ev.title, body: ev.body })}><Icon name="edit" size={14} /></button>
                    <button class="icon danger" title="Supprimer" aria-label="Supprimer l'événement" onclick={() => (confirmDelete = k)}><Icon name="trash" size={14} /></button>
                  </span>
                </div>
                {#if ev.body}<p class="body">{@html inline(ev.body)}</p>{/if}
                {#if linked(ev).length}
                  <div class="ents">
                    {#each linked(ev) as e (e.id)}<button onclick={() => onselect(e.id)}>{e.name}</button>{/each}
                  </div>
                {/if}
                {#if confirmDelete === k}
                  <div class="confirm" transition:slide={{ duration: 120 }}>
                    <span>Retirer cet événement de la chronologie ?</span>
                    <Button size="sm" variant="ghost" onclick={() => (confirmDelete = null)}>Annuler</Button>
                    <Button size="sm" variant="danger" onclick={() => remove(grp.g, i)} disabled={saving}>Retirer</Button>
                  </div>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
        <li class="add">
          {#if form?.kind === "new" && form.group === grp.g}
            <form class="edit" onsubmit={(e) => { e.preventDefault(); submit(); }} transition:slide={{ duration: 150 }}>
              <div class="row2">
                <input bind:value={form.date} placeholder="Date (facultative)" aria-label="Date" class="date" />
                <!-- svelte-ignore a11y_autofocus -->
                <input bind:value={form.title} placeholder="Événement" aria-label="Titre de l'événement" autofocus />
              </div>
              <textarea bind:value={form.body} rows="3" placeholder="Ce qui se passe, en une ou deux phrases" aria-label="Description"></textarea>
              <div class="row"><Button size="sm" variant="ghost" type="button" onclick={() => (form = null)}>Annuler</Button><Button size="sm" type="submit" disabled={saving || !(form.title.trim() || form.date.trim())}>Ajouter</Button></div>
            </form>
          {:else}
            <button class="add-btn" onclick={() => (form = { kind: "new", group: grp.g, date: "", title: "", body: "" })}>
              <Icon name="plus" size={14} /> Événement{grp.era ? ` dans « ${grp.era.title} »` : ""}
            </button>
          {/if}
        </li>
      {/each}
      <li class="add era-add">
        {#if form?.kind === "era" && form.index === null}
          <form class="edit" onsubmit={(e) => { e.preventDefault(); submit(); }} transition:slide={{ duration: 150 }}>
            <!-- svelte-ignore a11y_autofocus -->
            <input bind:value={form.title} placeholder="Nom de l'ère" aria-label="Nom de l'ère" autofocus required />
            <input bind:value={form.date} placeholder="Repère (facultatif) : 1692 – 1750, il y a mille ans…" aria-label="Repère de date" />
            <div class="row"><Button size="sm" variant="ghost" type="button" onclick={() => (form = null)}>Annuler</Button><Button size="sm" type="submit" disabled={saving || !form.title.trim()}>Ajouter l'ère</Button></div>
          </form>
        {:else}
          <button class="add-btn" onclick={() => (form = { kind: "era", index: null, date: "", title: "" })}><Icon name="plus" size={14} /> Nouvelle ère</button>
        {/if}
      </li>
    </ol>

    {#if tl.questions.length}
      <section class="questions">
        <h3><Icon name="quest" size={16} /> Questions ouvertes</h3>
        <ul>
          {#each tl.questions as q, i (i)}<li>{@html inline(q)}</li>{/each}
        </ul>
      </section>
    {/if}
  {/if}
</div>

<style>
  .frise {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-4);
    max-width: 880px;
  }
  .skeleton {
    height: 320px;
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface-sunken);
  }
  .empty,
  .prose-note {
    padding: var(--lf-space-4) var(--lf-space-5);
    border: 1px dashed var(--lf-border-strong);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
  }
  .empty h2 {
    margin: 0 0 var(--lf-space-2);
    font-family: var(--lf-font-display);
  }
  .prose-note p {
    margin: 0 0 var(--lf-space-3);
    color: var(--lf-text-dim);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--lf-space-3);
  }
  .head > div:first-child {
    flex: 1;
    min-width: 220px;
  }
  .head h2 {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-2xl);
  }
  .sub {
    margin: 2px 0 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-2);
  }
  .error {
    margin: 0;
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  .plan {
    border: 1px solid var(--lf-accent);
    border-radius: var(--lf-radius-lg);
    padding: var(--lf-space-3) var(--lf-space-4);
    background: var(--lf-bg);
  }
  .plan h3 {
    margin: 0 0 var(--lf-space-2);
    font-family: var(--lf-font-display);
  }
  .strip {
    display: flex;
    gap: 3px;
    overflow-x: auto;
  }
  .strip a {
    min-width: 96px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border-radius: var(--lf-radius-sm);
    background: var(--lf-ink);
    color: var(--lf-on-ink);
    text-decoration: none;
    font-size: var(--lf-text-sm);
  }
  .strip a:hover {
    background: var(--lf-ink-raised);
  }
  .strip a.now {
    background: var(--lf-accent);
    color: var(--lf-on-accent);
  }
  .strip .t {
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .strip .d {
    opacity: 0.75;
    font-size: var(--lf-text-xs);
  }
  .intro {
    color: var(--lf-text-dim);
  }
  .line {
    list-style: none;
    margin: 0;
    padding: 0 0 0 26px;
    position: relative;
  }
  .line::before {
    content: "";
    position: absolute;
    left: 8px;
    top: 6px;
    bottom: 6px;
    width: 2px;
    background: var(--lf-border-strong);
  }
  .era {
    position: relative;
    margin: var(--lf-space-5) 0 var(--lf-space-2) -26px;
    padding: var(--lf-space-3) var(--lf-space-4);
    border-radius: var(--lf-radius-md);
    background: var(--lf-ink);
    color: var(--lf-on-ink);
    scroll-margin-top: 80px;
  }
  .era:first-child {
    margin-top: 0;
  }
  .era.now {
    box-shadow: inset 4px 0 0 var(--lf-accent);
  }
  .era-head {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    flex-wrap: wrap;
  }
  .era h3 {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-xl);
    letter-spacing: 0.01em;
  }
  .era .icon {
    color: var(--lf-on-ink-dim);
  }
  .era-intro {
    margin-top: var(--lf-space-2);
    color: var(--lf-on-ink-dim);
    font-size: var(--lf-text-sm);
  }
  .era-intro :global(table) {
    border-collapse: collapse;
  }
  .era-intro :global(td),
  .era-intro :global(th) {
    border: 1px solid var(--lf-ink-line);
    padding: 3px 8px;
  }
  .pill {
    padding: 1px 9px;
    border-radius: var(--lf-radius-pill);
    background: var(--lf-accent-soft);
    color: var(--lf-accent-strong);
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-sm);
    white-space: nowrap;
  }
  .era .pill {
    background: color-mix(in srgb, var(--lf-on-ink) 14%, transparent);
    color: var(--lf-on-ink);
  }
  .nowtag {
    padding: 1px 8px;
    border-radius: var(--lf-radius-pill);
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    font-size: var(--lf-text-xs);
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .event {
    position: relative;
    margin: var(--lf-space-2) 0;
  }
  .dot {
    position: absolute;
    left: -23px;
    top: 14px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--lf-surface);
    border: 2px solid var(--lf-accent);
  }
  .event.now .dot {
    background: var(--lf-accent);
  }
  .card {
    padding: var(--lf-space-2) var(--lf-space-3);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
  }
  .card-head {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    flex-wrap: wrap;
  }
  .grow {
    flex: 1;
  }
  .acts {
    display: flex;
    gap: 2px;
    opacity: 0;
    transition: opacity var(--lf-dur-fast);
  }
  .card:hover .acts,
  .card:focus-within .acts {
    opacity: 1;
  }
  @media (hover: none) {
    .acts {
      opacity: 1;
    }
  }
  .icon {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .icon:hover:not(:disabled) {
    background: var(--lf-bg);
    color: var(--lf-text);
  }
  .era .icon:hover {
    background: var(--lf-ink-raised);
    color: var(--lf-on-ink);
  }
  .icon:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .icon.danger:hover {
    color: var(--lf-danger);
  }
  .icon svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .body {
    margin: 4px 0 0;
    font-family: var(--lf-font-story);
    line-height: 1.55;
  }
  .ents {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
  }
  .ents button {
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-pill);
    background: var(--lf-bg);
    padding: 1px 9px;
    font: inherit;
    font-size: var(--lf-text-xs);
    color: var(--lf-text);
    cursor: pointer;
  }
  .ents button:hover {
    border-color: var(--lf-accent);
  }
  .confirm {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-2);
    font-size: var(--lf-text-sm);
  }
  .confirm span {
    flex: 1;
  }
  .add {
    margin: 2px 0 var(--lf-space-2);
  }
  .add-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: none;
    padding: 4px 0;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .add-btn:hover {
    color: var(--lf-accent);
  }
  .era-add {
    margin-left: -26px;
    margin-top: var(--lf-space-4);
  }
  .edit {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--lf-space-2) var(--lf-space-3);
    border: 1px solid var(--lf-accent);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: var(--lf-text);
  }
  .edit input,
  .edit textarea {
    padding: 6px 8px;
    border: 1px solid var(--lf-border);
    border-radius: 8px;
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
  }
  .edit textarea {
    resize: vertical;
    font-family: var(--lf-font-story);
  }
  .row2 {
    display: flex;
    gap: 6px;
  }
  .row2 input {
    flex: 1;
    min-width: 0;
  }
  .row2 .date {
    flex: 0 0 34%;
  }
  .row {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .questions {
    padding: var(--lf-space-3) var(--lf-space-4);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
  }
  .questions h3 {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 var(--lf-space-2);
    font-family: var(--lf-font-display);
  }
  .questions ul {
    margin: 0;
    padding-left: 1.2em;
  }
  .questions li {
    margin: 4px 0;
  }
</style>
