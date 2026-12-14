<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { fade } from "svelte/transition";
  import {
    ApiError,
    analyzeSection,
    createSection,
    deleteSection,
    listFullSections,
    reorderSections,
    updateSection,
    type BibleSectionFull,
    type CodexEntry,
    type EditPlan,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { mdHeadings } from "./md";
  import RichEditor from "./RichEditor.svelte";
  import EditReview from "./EditReview.svelte";
  import { XREF_EVENT, type XrefTarget } from "./xref";

  // Onglet Bible (R5) : la bible elle-même, section par section, dans un
  // éditeur visuel. Enregistrement automatique quelques secondes après la
  // dernière frappe ; le MJ et les dossiers lisent aussitôt la version à jour.
  let {
    bibleId,
    entries,
    onselect,
    onchanged,
    focus = null,
  }: {
    bibleId: string;
    entries: CodexEntry[];
    onselect: (entryId: string) => void;
    /** Cible d'un lien interne suivi depuis un autre onglet. */
    focus?: XrefTarget | null;
    /** Titres ou ordre changés : l'atelier peut revoir ce qui en dépend. */
    onchanged?: () => void;
  } = $props();

  const SAVE_DELAY = 2500;

  let sections = $state<BibleSectionFull[] | null>(null);
  let selectedId = $state<string | null>(null);
  let loadError = $state<string | null>(null);
  let editorKey = $state(0);

  // Enregistrement
  let pending: { sid: string; md: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let status = $state<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  let saveError = $state<string | null>(null);
  let conflict = $state<{ sid: string; md: string; theirs: BibleSectionFull } | null>(null);

  let confirmDelete = $state(false);

  const selected = $derived(sections?.find((s) => s.id === selectedId) ?? null);

  /** Ordre d'affichage : en profondeur, chaque section sous son parent. */
  const tree = $derived.by(() => {
    const list = sections ?? [];
    const kids = new Map<string | null, BibleSectionFull[]>();
    for (const s of list) {
      const p = s.parent_id && list.some((x) => x.id === s.parent_id) ? s.parent_id : null;
      kids.set(p, [...(kids.get(p) ?? []), s]);
    }
    const out: Array<{ s: BibleSectionFull; depth: number }> = [];
    const walk = (p: string | null, depth: number) => {
      for (const s of (kids.get(p) ?? []).sort((a, b) => a.sort_order - b.sort_order)) {
        out.push({ s, depth });
        walk(s.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  });

  const fold = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\*.*?\*|\(.*?\)/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  /** Fiches du codex qui ont un bloc titré dans la section ouverte. */
  const inSection = $derived.by(() => {
    if (!selected) return [];
    const heads = new Set(mdHeadings(selected.content_md).map((h) => fold(h.text)));
    return entries.filter((e) => [e.name, ...e.aliases].some((n) => heads.has(fold(n))));
  });

  async function load(keep = selectedId) {
    try {
      sections = await listFullSections(bibleId);
      const first = tree.find((t) => t.s.kind === "section")?.s ?? sections[0];
      selectedId = keep && sections.some((s) => s.id === keep) ? keep : (first?.id ?? null);
      editorKey++;
    } catch (err) {
      loadError = err instanceof ApiError ? err.message : "La bible n'a pas pu être chargée.";
    }
  }
  onMount(() => {
    void load(null).then(() => {
      const f = untrack(() => focus);
      if (f) void goTo(f);
    });
    const onXref = (e: Event) => void goTo((e as CustomEvent<XrefTarget>).detail);
    window.addEventListener(XREF_EVENT, onXref);
    return () => window.removeEventListener(XREF_EVENT, onXref);
  });

  // ── Liens internes ──

  /** Ce qu'un lien peut viser : chaque section et ses intertitres. */
  const targets = $derived(
    (sections ?? [])
      .filter((s) => s.kind === "section")
      .map((s) => ({
        section: s.title,
        headings: [
          ...new Set(
            mdHeadings(s.content_md)
              .filter((h) => h.level >= 3)
              .map((h) => h.text),
          ),
        ],
      })),
  );
  let flashMsg = $state<string | null>(null);

  async function goTo(t: XrefTarget) {
    if (!sections) return;
    const want = fold(t.section);
    const target = sections.find((s) => fold(s.title) === want) ?? sections.find((s) => fold(s.title).includes(want));
    if (!target) {
      flashMsg = `Lien cassé : la section « ${t.section} » n'existe plus.`;
      return;
    }
    flashMsg = null;
    await open(target.id);
    await tick();
    requestAnimationFrame(() => {
      const area = document.querySelector<HTMLElement>(".bible .area");
      let el: HTMLElement | null = null;
      if (t.heading) {
        const h = fold(t.heading);
        el = Array.from(area?.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? []).find((x) => fold(x.textContent ?? "") === h) ?? null;
        if (!el) flashMsg = `Intertitre « ${t.heading} » introuvable dans « ${target.title} ».`;
      }
      (el ?? document.querySelector<HTMLElement>(".bible .head"))?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (el) {
        el.classList.add("flash");
        setTimeout(() => el?.classList.remove("flash"), 1600);
      }
    });
  }

  // ── Analyse (doublons, contradictions, passages flous) ──
  let analysis = $state<{ sid: string; plan: EditPlan } | null>(null);
  let analyzing = $state(false);

  async function analyze() {
    if (!selected || analyzing) return;
    const sid = selected.id;
    if (!(await flush())) return;
    analyzing = true;
    saveError = null;
    try {
      analysis = { sid, plan: await analyzeSection(bibleId, sid) };
    } catch (err) {
      saveError = err instanceof ApiError ? err.message : "L'analyse a échoué.";
    } finally {
      analyzing = false;
    }
  }

  async function analysisDone(n: number) {
    analysis = null;
    await load(selectedId);
    if (n) {
      status = "saved";
      onchanged?.();
    }
  }

  // ── Enregistrement ──

  function onEdit(md: string) {
    if (!selected) return;
    pending = { sid: selected.id, md };
    status = "dirty";
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), SAVE_DELAY);
  }

  async function flush(force = false): Promise<boolean> {
    clearTimeout(timer);
    const job = pending;
    if (!job || !sections) return true;
    const section = sections.find((s) => s.id === job.sid);
    if (!section) return true;
    pending = null;
    status = "saving";
    saveError = null;
    try {
      const saved = await updateSection(bibleId, job.sid, {
        content_md: job.md,
        ...(force ? {} : { base_updated_at: section.updated_at }),
      });
      sections = sections.map((s) => (s.id === saved.id ? saved : s));
      if (!pending) status = "saved";
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === "section_conflict") {
        const theirs = (err.body as { section?: BibleSectionFull } | undefined)?.section;
        if (theirs) conflict = { sid: job.sid, md: job.md, theirs };
      } else {
        // Pas perdu : on retentera à la prochaine frappe ou au changement de section.
        pending ??= job;
      }
      status = "error";
      saveError = err instanceof ApiError ? err.message : "L'enregistrement a échoué.";
      return false;
    }
  }

  async function keepMine() {
    if (!conflict) return;
    pending = { sid: conflict.sid, md: conflict.md };
    conflict = null;
    await flush(true);
  }
  function takeTheirs() {
    if (!conflict || !sections) return;
    const theirs = conflict.theirs;
    sections = sections.map((s) => (s.id === theirs.id ? theirs : s));
    conflict = null;
    status = "idle";
    saveError = null;
    editorKey++;
  }

  async function open(sid: string) {
    if (sid === selectedId) return;
    if (!(await flush())) return;
    analysis = null;
    selectedId = sid;
    confirmDelete = false;
    status = "idle";
    editorKey++;
  }

  function beforeUnload(e: BeforeUnloadEvent) {
    if (pending) {
      void flush();
      e.preventDefault();
    }
  }
  onDestroy(() => void flush());

  // ── Sections : titre, ordre, ajout, suppression ──

  async function rename(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const title = input.value.trim();
    if (!selected || !title || title === selected.title) {
      input.value = selected?.title ?? "";
      return;
    }
    try {
      const saved = await updateSection(bibleId, selected.id, { title });
      sections = sections!.map((s) => (s.id === saved.id ? { ...s, title: saved.title, updated_at: saved.updated_at } : s));
      onchanged?.();
    } catch (err) {
      saveError = err instanceof ApiError ? err.message : "Le titre n'a pas pu être changé.";
      input.value = selected.title;
    }
  }

  async function move(delta: -1 | 1) {
    if (!sections || !selected) return;
    if (!(await flush())) return;
    const siblings = tree.filter((t) => (t.s.parent_id ?? null) === (selected.parent_id ?? null)).map((t) => t.s);
    const k = siblings.findIndex((s) => s.id === selected.id);
    const other = siblings[k + delta];
    if (!other) return;
    const order = [...sections].sort((a, b) => a.sort_order - b.sort_order).map((s) => s.id);
    const i = order.indexOf(selected.id);
    const j = order.indexOf(other.id);
    [order[i], order[j]] = [order[j], order[i]];
    try {
      sections = await reorderSections(bibleId, order);
      onchanged?.();
    } catch (err) {
      saveError = err instanceof ApiError ? err.message : "L'ordre n'a pas pu être changé.";
    }
  }

  async function add() {
    if (!(await flush())) return;
    try {
      const s = await createSection(bibleId, "Nouvelle section");
      sections = [...(sections ?? []), s];
      selectedId = s.id;
      editorKey++;
      onchanged?.();
      queueMicrotask(() => document.querySelector<HTMLInputElement>(".bible .title-input")?.select());
    } catch (err) {
      saveError = err instanceof ApiError ? err.message : "La section n'a pas pu être créée.";
    }
  }

  async function remove() {
    if (!selected || !sections) return;
    const sid = selected.id;
    if (pending?.sid === sid) pending = null;
    try {
      await deleteSection(bibleId, sid);
      confirmDelete = false;
      await load(null);
      onchanged?.();
    } catch (err) {
      saveError = err instanceof ApiError ? err.message : "La section n'a pas pu être supprimée.";
    }
  }

  const words = (md: string) => (md.match(/[\p{L}\p{N}’'-]+/gu) ?? []).length;
  const fmtWords = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(".", ",")} k mots` : `${n} mot${n > 1 ? "s" : ""}`);
  const sib = $derived(selected ? tree.filter((t) => (t.s.parent_id ?? null) === (selected.parent_id ?? null)) : []);
  const k = $derived(selected ? sib.findIndex((t) => t.s.id === selected.id) : -1);
</script>

<svelte:window onbeforeunload={beforeUnload} />

<div class="bible">
  {#if loadError}
    <p class="error" role="alert">{loadError}</p>
  {:else if !sections}
    <div class="skeleton" aria-busy="true"></div>
  {:else}
    <nav class="toc" aria-label="Sections de la bible">
      <ul>
        {#each tree as { s, depth } (s.id)}
          <li style="--depth: {depth}">
            <button class:on={s.id === selectedId} class:folder={s.kind === "folder"} onclick={() => open(s.id)}>
              <span class="t">{s.title}</span>
              {#if s.kind === "section"}
                <span class="n">{s.content_md.trim() ? fmtWords(words(s.content_md)) : "vide"}</span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
      <button class="add" onclick={add}><Icon name="plus" size={15} /> Nouvelle section</button>
    </nav>

    <section class="main">
      {#if selected}
        <header class="head">
          <input class="title-input" value={selected.title} aria-label="Titre de la section" maxlength={200} onchange={rename} onkeydown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} />
          <div class="actions">
            <span class="status" data-s={status} aria-live="polite">
              {#if status === "dirty"}Modifié{:else if status === "saving"}Enregistrement…{:else if status === "saved"}<Icon name="check" size={14} /> Enregistré dans la bible{:else if status === "error"}Non enregistré{/if}
            </span>
            {#if selected.kind === "section" && selected.content_md.trim()}
              <Button loading={analyzing} size="sm" variant="secondary" onclick={analyze} disabled={analyzing || !!analysis}>
                <Icon name="wand" size={14} /> {analyzing ? "Analyse…" : "Analyser"}
              </Button>
            {/if}
            <button class="icon" onclick={() => move(-1)} disabled={k <= 0} title="Monter" aria-label="Monter la section">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            </button>
            <button class="icon" onclick={() => move(1)} disabled={k < 0 || k >= sib.length - 1} title="Descendre" aria-label="Descendre la section">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
            </button>
            <button class="icon danger" onclick={() => (confirmDelete = true)} title="Supprimer la section" aria-label="Supprimer la section"><Icon name="trash" size={16} /></button>
          </div>
        </header>

        {#if confirmDelete}
          <div class="confirm" in:fade={{ duration: 120 }}>
            <span>
              Supprimer « {selected.title} » ?
              {#if selected.content_md.trim()}Son texte ({fmtWords(words(selected.content_md))}) quittera la bible.{/if}
              {#if tree.some((t) => t.s.parent_id === selected.id)}Ses sous-sections remonteront d'un cran.{/if}
            </span>
            <Button size="sm" variant="ghost" onclick={() => (confirmDelete = false)}>Annuler</Button>
            <Button size="sm" variant="danger" onclick={remove}>Supprimer</Button>
          </div>
        {/if}

        {#if conflict}
          <div class="conflict" role="alert">
            <p><strong>Cette section a changé ailleurs</strong> (depuis un dossier ou un autre onglet) pendant que vous écriviez.</p>
            <Button size="sm" variant="ghost" onclick={takeTheirs}>Reprendre la version à jour</Button>
            <Button size="sm" onclick={keepMine}>Garder ma version</Button>
          </div>
        {:else if saveError}
          <p class="error" role="alert">{saveError}</p>
        {/if}
        {#if flashMsg}<p class="error" role="status">{flashMsg}</p>{/if}

        {#if analyzing}
          <p class="muted" aria-live="polite">Relecture de « {selected.title} » : doublons, contradictions, passages flous, renvois… (une trentaine de secondes)</p>
        {/if}
        {#if analysis && analysis.sid === selected.id}
          <div class="analysis" in:fade={{ duration: 150 }}>
            <h3>Analyse de « {selected.title} »</h3>
            <EditReview
              {bibleId}
              plan={analysis.plan}
              applyLabel="Corriger"
              sectionId={analysis.sid}
              oncancel={() => (analysis = null)}
              ondone={(_s, n) => analysisDone(n)}
            />
          </div>
        {/if}

        {#if inSection.length}
          <div class="ents">
            <span>Fiches dans cette section</span>
            {#each inSection as e (e.id)}
              <button onclick={() => onselect(e.id)}>{e.name}</button>
            {/each}
          </div>
        {/if}

        {#if selected.kind === "folder"}
          <p class="muted">Ce dossier regroupe des sections ; il n'a pas de texte à lui. Ouvrez l'une de ses sections pour écrire.</p>
        {:else}
          {#key `${selected.id}:${editorKey}`}
            <RichEditor
              value={selected.content_md}
              onchange={onEdit}
              {targets}
              label="Texte de la section {selected.title}"
              placeholder="Cette section est vide. Écrivez ici : intertitres, listes, citations… tout est mis en forme au fil de la frappe."
            />
          {/key}
        {/if}
      {/if}
    </section>
  {/if}
</div>

<style>
  .bible {
    display: grid;
    grid-template-columns: 250px minmax(0, 1fr);
    gap: var(--lf-space-4);
    align-items: start;
  }
  @media (max-width: 860px) {
    .bible {
      grid-template-columns: 1fr;
    }
  }
  .toc {
    position: sticky;
    top: var(--lf-space-3);
    max-height: calc(100vh - 2 * var(--lf-space-3));
    overflow-y: auto;
    padding: 8px;
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
  }
  .toc ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .toc li button {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 7px 10px 7px calc(10px + var(--depth) * 14px);
    border: 0;
    border-radius: 9px;
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-sm);
    text-align: left;
    cursor: pointer;
  }
  .toc li button:hover {
    background: var(--lf-bg);
  }
  .toc li button.on {
    background: color-mix(in srgb, var(--lf-accent) 12%, transparent);
    color: var(--lf-accent);
    font-weight: 700;
  }
  .toc li button.folder {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs, 0.75rem);
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  .t {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .n {
    flex: none;
    color: var(--lf-text-dim);
    font-size: 11px;
    font-weight: 400;
  }
  .add {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    margin-top: 6px;
    padding: 8px 10px;
    border: 1px dashed var(--lf-border);
    border-radius: 9px;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .add:hover {
    border-color: var(--lf-accent);
    color: var(--lf-accent);
  }
  .main {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
    min-width: 0;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-3);
  }
  .title-input {
    flex: 1;
    min-width: 200px;
    padding: 4px 6px;
    margin-left: -6px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: none;
    font-family: var(--lf-font-display);
    font-size: 1.6rem;
    color: var(--lf-text);
  }
  .title-input:hover {
    border-color: var(--lf-border);
  }
  .title-input:focus {
    outline: none;
    border-color: var(--lf-accent);
    background: var(--lf-surface);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-right: 8px;
    color: var(--lf-text-dim);
    font-size: 12px;
  }
  .status[data-s="saved"] {
    color: var(--lf-live, #2f7d4f);
  }
  .status[data-s="error"] {
    color: var(--lf-danger);
  }
  .icon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 1px solid var(--lf-border);
    border-radius: 9px;
    background: var(--lf-surface);
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .icon:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .icon:not(:disabled):hover {
    color: var(--lf-text);
  }
  .icon.danger:hover {
    border-color: var(--lf-danger);
    color: var(--lf-danger);
  }
  .icon svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .confirm,
  .analysis {
    border: 1px solid var(--lf-accent);
    border-radius: var(--lf-radius-lg);
    padding: var(--lf-space-3) var(--lf-space-4);
    background: var(--lf-bg);
  }
  .analysis h3 {
    margin: 0 0 var(--lf-space-2);
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .bible :global(.area .flash) {
    animation: xref-flash 1.6s ease-out;
  }
  @keyframes xref-flash {
    from {
      background: var(--lf-accent-soft);
    }
    to {
      background: transparent;
    }
  }
  .conflict {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border-radius: var(--lf-radius-lg);
    background: color-mix(in srgb, var(--lf-danger) 8%, var(--lf-surface));
    font-size: var(--lf-text-sm);
  }
  .confirm span,
  .conflict p {
    flex: 1;
    margin: 0;
  }
  .error {
    margin: 0;
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  .muted {
    color: var(--lf-text-dim);
  }
  .ents {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: var(--lf-text-sm);
  }
  .ents span {
    margin-right: 4px;
    color: var(--lf-text-dim);
  }
  .ents button {
    padding: 3px 10px;
    border: 1px solid var(--lf-border);
    border-radius: 999px;
    background: var(--lf-surface);
    font: inherit;
    cursor: pointer;
  }
  .ents button:hover {
    border-color: var(--lf-accent);
    color: var(--lf-accent);
  }
  .skeleton {
    height: 320px;
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface-sunken, #eee);
  }
</style>
