<script lang="ts">
  import { onMount, tick } from "svelte";
  import { fade, fly } from "svelte/transition";
  import {
    ApiError,
    createPassage,
    getDossier,
    updatePassage,
    type CodexEntry,
    type CodexKindSpec,
    type Dossier,
    type DossierPassage,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { portal } from "../ui/portal";
  import { KIND_LOOK } from "./kinds";
  import { mdHeadings, mdHtml } from "./md";

  // Dossier d'une fiche (R5) : le texte long que la bible consacre à
  // l'entité, à lire et à écrire en pleine page. Rien n'est copié : chaque
  // passage est lu dans la bible et s'y réécrit en place, si bien que ce que
  // les sessions d'écriture et la boîte canon y ajoutent apparaît ici.
  let {
    bibleId,
    entry,
    kinds,
    onclose,
    onwrite,
    oncard,
  }: {
    bibleId: string;
    entry: CodexEntry;
    kinds: CodexKindSpec[];
    onclose: () => void;
    /** Ouvre une session d'écriture sur la fiche. */
    onwrite: (text: string) => void;
    /** Revient à la fiche courte (champs, liens, image). */
    oncard: () => void;
  } = $props();

  const look = $derived(KIND_LOOK[entry.kind]);
  const kindLabel = $derived(kinds.find((k) => k.kind === entry.kind)?.label ?? "");

  let data = $state<Dossier | null>(null);
  let error = $state<string | null>(null);
  let saving = $state(false);
  // Passage en cours d'édition (par index) et son brouillon.
  let editing = $state<number | null>(null);
  let draft = $state("");
  let bodyEl = $state<HTMLElement | null>(null);

  async function load() {
    try {
      data = await getDossier(bibleId, entry.id);
      if (!data.passages.length) startNew();
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Le dossier est indisponible.";
    }
  }
  onMount(load);

  // ── Lecture ──
  const words = $derived(
    data ? data.passages.reduce((n, p) => n + p.content_md.split(/\s+/).filter(Boolean).length, 0) : 0,
  );
  const toc = $derived(
    (data?.passages ?? []).map((p, i) => ({
      i,
      title: p.heading ?? p.section_title,
      where: p.section_title,
      subs: mdHeadings(p.content_md).slice(p.heading ? 1 : 0, 14),
    })),
  );
  async function jump(id: string) {
    await tick();
    bodyEl?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ── Écriture ──
  function edit(i: number) {
    if (!data) return;
    editing = i;
    draft = data.passages[i].content_md;
    void tick().then(() => bodyEl?.querySelector<HTMLTextAreaElement>(".editor")?.focus());
  }
  async function save(p: DossierPassage) {
    if (draft === p.content_md) {
      editing = null;
      return;
    }
    saving = true;
    error = null;
    try {
      data = await updatePassage(bibleId, entry.id, p.section_id, p.content_md, draft);
      editing = null;
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Le passage n'a pas pu être enregistré.";
      if (err instanceof ApiError && err.code === "dossier_conflict") {
        editing = null;
        await load();
      }
    } finally {
      saving = false;
    }
  }

  // Premier passage : un canevas selon le type, dans la section proposée.
  const TEMPLATE: Record<string, string[]> = {
    character: ["Parcours", "Ce qui le ou la définit", "Relations", "Nœuds à exploiter"],
    location: ["Histoire", "Ce qu'on y trouve", "Qui y vit", "Ce qui s'y joue"],
    faction: ["Origines", "Fonctionnement", "Figures", "Ambitions et tensions"],
    item: ["Origine", "Pouvoirs et limites", "Qui le convoite"],
    quest: ["Situation de départ", "Déroulé", "Personnages en jeu", "Secrets et retournements", "Issues possibles"],
  };
  const DEFAULT_TEMPLATE = ["Principe", "Conséquences", "À explorer"];
  let creating = $state(false);
  let newSection = $state("");
  let newText = $state("");
  function startNew() {
    creating = true;
    newSection = data?.default_section_id ?? data?.sections[0]?.id ?? "";
    newText = (TEMPLATE[entry.kind] ?? DEFAULT_TEMPLATE).map((h) => `#### ${h}\n\n`).join("\n");
  }
  /** Retire les intertitres du canevas restés vides (sans texte jusqu'au titre suivant de même rang). */
  function dropEmptyHeadings(md: string): string {
    const lines = md.split("\n");
    const level = (l: string) => /^(#{1,6})\s/.exec(l)?.[1].length ?? 0;
    const keep = lines.map((l, i) => {
      const lv = level(l);
      if (!lv) return true;
      for (let j = i + 1; j < lines.length; j++) {
        const lj = level(lines[j]);
        if (lj && lj <= lv) return false;
        if (!lj && lines[j].trim()) return true;
      }
      return false;
    });
    return lines
      .filter((_, i) => keep[i])
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  async function create() {
    const text = dropEmptyHeadings(newText);
    if (!text.split("\n").some((l) => l.trim() && !/^#{1,6}\s/.test(l)) || !newSection) {
      error = "Écrivez au moins quelques lignes sous un intertitre.";
      return;
    }
    saving = true;
    error = null;
    try {
      data = await createPassage(bibleId, entry.id, newSection, text);
      creating = false;
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Le dossier n'a pas pu être écrit.";
    } finally {
      saving = false;
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape" && editing === null && !creating) onclose();
    if ((e.metaKey || e.ctrlKey) && e.key === "s" && editing !== null && data) {
      e.preventDefault();
      void save(data.passages[editing]);
    }
  }
  const sectionTitle = (id: string) => data?.sections.find((s) => s.id === id)?.title ?? "";
</script>

<svelte:window onkeydown={onKey} />

<div class="layer" use:portal>
  <div class="scrim" transition:fade={{ duration: 180 }} onclick={() => editing === null && onclose()} aria-hidden="true"></div>
  <div class="dossier" role="dialog" aria-modal="true" aria-label="Dossier : {entry.name}" transition:fly={{ y: 24, duration: 300 }}>
    <header class="head" style="--tint: {look.tint}">
      <div class="portrait">
        {#if entry.image_url}<img src={entry.image_url} alt="" />{:else}<Icon name={look.icon} size={30} />{/if}
      </div>
      <div class="id">
        <p class="kind">{kindLabel} · dossier</p>
        <h2>{entry.name}</h2>
        {#if entry.summary}<p class="summary">{entry.summary}</p>{/if}
        {#if data?.passages.length}
          <p class="meta">{data.passages.length} passage{data.passages.length > 1 ? "s" : ""} de la bible · {words.toLocaleString("fr-FR")} mots</p>
        {/if}
      </div>
      <div class="head-actions">
        <Button size="sm" variant="secondary" onclick={() => onwrite(`Développons ${entry.name} : `)}>
          <Icon name="feather" size={15} /> Creuser en session d'écriture
        </Button>
        <Button size="sm" variant="ghost" onclick={oncard}>Fiche</Button>
        <button class="close" onclick={onclose} aria-label="Fermer le dossier"><Icon name="close" /></button>
      </div>
    </header>

    <div class="layout">
      {#if toc.length > 1 || toc.some((t) => t.subs.length)}
        <nav class="toc" aria-label="Sommaire du dossier">
          {#each toc as t (t.i)}
            <button class="toc-main" onclick={() => jump(`p${t.i}`)}>{t.title}</button>
            {#each t.subs as s, j (j)}
              <button class="toc-sub" style="--depth: {Math.max(0, s.level - 3)}" onclick={() => jump(`p${t.i}-h-${j + (data?.passages[t.i].heading ? 1 : 0)}`)}>{s.text}</button>
            {/each}
          {/each}
        </nav>
      {/if}

      <div class="body" bind:this={bodyEl}>
        {#if error}<p class="error" role="alert" transition:fade={{ duration: 150 }}>{error}</p>{/if}

        {#if !data}
          <p class="muted">Lecture de la bible…</p>
        {:else}
          {#each data.passages as p, i (p.section_id + (p.heading ?? "") + i)}
            <section class="passage" id="p{i}">
              <div class="where">
                <span><Icon name="library" size={13} /> {p.heading ? `Dans « ${p.section_title} »` : "Section entière de la bible"}</span>
                {#if editing !== i}
                  <button class="edit" onclick={() => edit(i)} disabled={editing !== null}><Icon name="edit" size={14} /> Modifier</button>
                {/if}
              </div>
              {#if editing === i}
                <textarea class="editor" bind:value={draft} rows={Math.min(40, Math.max(10, draft.split("\n").length + 2))} aria-label="Texte du passage"></textarea>
                <div class="edit-bar">
                  <span class="hint">Markdown : ### titre, **gras**, *italique*, - liste, &gt; note. Ctrl+S pour enregistrer.</span>
                  <Button size="sm" variant="ghost" onclick={() => (editing = null)} disabled={saving}>Annuler</Button>
                  <Button size="sm" onclick={() => save(p)} disabled={saving}>{saving ? "Enregistrement…" : "Enregistrer dans la bible"}</Button>
                </div>
              {:else}
                <div class="prose">{@html mdHtml(p.content_md, { baseLevel: 2, idPrefix: `p${i}-h` })}</div>
              {/if}
            </section>
          {/each}

          {#if creating}
            <section class="passage new" in:fade={{ duration: 150 }}>
              <h3>Écrire le dossier de {entry.name}</h3>
              <p class="muted">
                Le texte rejoint la bible, sous un titre « {entry.name} » : le MJ le lira, et vous le retrouverez ici.
                Remplissez les intertitres qui vous parlent, supprimez les autres.
              </p>
              <label class="target">
                <span>Section de la bible</span>
                <select bind:value={newSection}>
                  {#each data.sections as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
                </select>
              </label>
              <textarea class="editor" bind:value={newText} rows="16" aria-label="Texte du dossier"></textarea>
              <div class="edit-bar">
                <span class="grow"></span>
                {#if data.passages.length}<Button size="sm" variant="ghost" onclick={() => (creating = false)}>Annuler</Button>{/if}
                <Button size="sm" onclick={create} disabled={saving}>{saving ? "Écriture…" : `Ajouter à « ${sectionTitle(newSection)} »`}</Button>
              </div>
            </section>
          {:else}
            <button class="add" onclick={startNew}><Icon name="plus" size={15} /> Ajouter un passage</button>
          {/if}

          {#if data.mentions.length}
            <section class="mentions">
              <h3>Ailleurs dans la bible</h3>
              <ul>
                {#each data.mentions as m, i (i)}
                  <li>
                    <p class="m-where">{m.section_title}{#if m.heading}{" › "}{m.heading}{/if}</p>
                    <div class="m-text">{@html mdHtml(m.excerpt)}</div>
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .layer {
    position: relative;
    z-index: 40;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 30;
    background: rgb(23 21 18 / 0.45);
  }
  .dossier {
    position: fixed;
    z-index: 31;
    inset: var(--lf-space-4);
    max-width: 1180px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--lf-surface);
    border-radius: var(--lf-radius-xl);
    box-shadow: var(--lf-shadow-lg);
  }
  .head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: var(--lf-space-4);
    align-items: center;
    padding: var(--lf-space-4) var(--lf-space-6, 32px);
    border-bottom: 1px solid var(--lf-border);
    background: linear-gradient(120deg, color-mix(in srgb, var(--tint) 12%, transparent), transparent 60%);
  }
  .portrait {
    display: grid;
    place-items: center;
    width: 76px;
    height: 76px;
    overflow: hidden;
    border-radius: 16px;
    background: color-mix(in oklab, var(--tint), var(--lf-ink) 70%);
    color: color-mix(in oklab, var(--tint), white 45%);
  }
  .portrait img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .id {
    min-width: 0;
  }
  .kind {
    margin: 0;
    font-size: var(--lf-text-xs);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--tint);
  }
  .id h2 {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: clamp(1.5rem, 3vw, 2.1rem);
    line-height: 1.1;
  }
  .summary {
    margin: 4px 0 0;
    max-width: 70ch;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .meta {
    margin: 4px 0 0;
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 10px;
    background: none;
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .close:hover {
    background: var(--lf-bg);
    color: var(--lf-text);
  }
  .layout {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .toc {
    flex: none;
    width: 230px;
    overflow-y: auto;
    display: grid;
    align-content: start;
    gap: 2px;
    padding: var(--lf-space-4) var(--lf-space-3);
    border-right: 1px solid var(--lf-border);
    background: var(--lf-bg);
  }
  .toc button {
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .toc button:hover {
    background: var(--lf-surface);
    color: var(--lf-text);
  }
  .toc-main {
    margin-top: 6px;
    color: var(--lf-text) !important;
    font-weight: 600 !important;
    font-size: var(--lf-text-sm);
  }
  .toc-sub {
    padding-left: calc(16px + var(--depth) * 12px) !important;
    font-size: var(--lf-text-xs);
  }
  .body {
    --read: 46rem;
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: var(--lf-space-4) var(--lf-space-6, 32px) var(--lf-space-8, 48px);
    scroll-padding-top: var(--lf-space-4);
  }
  .passage {
    max-width: var(--read);
    margin: 0 auto var(--lf-space-6, 32px);
  }
  .where {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 6px;
    padding-bottom: 6px;
    border-bottom: 1px dashed var(--lf-border);
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .where span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .edit {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    color: var(--lf-text-dim);
    font: inherit;
    cursor: pointer;
  }
  .edit:hover {
    color: var(--lf-text);
    border-color: var(--lf-accent);
  }
  .prose {
    font-family: var(--lf-font-serif, Georgia, serif);
    font-size: 1.04rem;
    line-height: 1.72;
  }
  .prose :global(h2),
  .prose :global(h3),
  .prose :global(h4),
  .prose :global(h5),
  .prose :global(h6) {
    margin: 1.4em 0 0.4em;
    font-family: var(--lf-font-display);
    line-height: 1.2;
    scroll-margin-top: var(--lf-space-4);
  }
  .prose :global(h2) {
    font-size: 1.7rem;
  }
  .prose :global(h3) {
    font-size: 1.45rem;
  }
  .prose :global(h4) {
    font-size: 1.2rem;
  }
  .prose :global(h5),
  .prose :global(h6) {
    font-size: 1.02rem;
    color: var(--lf-accent);
  }
  .prose :global(> :first-child) {
    margin-top: 0;
  }
  .prose :global(p),
  .prose :global(ul),
  .prose :global(ol) {
    margin: 0 0 0.85em;
  }
  .prose :global(li) {
    margin-bottom: 0.25em;
  }
  .prose :global(blockquote) {
    margin: 0 0 0.9em;
    padding: 0.6em 1em;
    border-left: 3px solid var(--lf-accent);
    border-radius: 0 10px 10px 0;
    background: color-mix(in srgb, var(--lf-accent) 6%, transparent);
    font-size: 0.95rem;
  }
  .prose :global(blockquote p:last-child) {
    margin-bottom: 0;
  }
  .prose :global(hr) {
    margin: 1.5em 0;
    border: 0;
    border-top: 1px solid var(--lf-border);
  }
  .prose :global(.md-table) {
    overflow-x: auto;
    margin: 0 0 1em;
  }
  .prose :global(table) {
    border-collapse: collapse;
    font-family: var(--lf-font-ui, inherit);
    font-size: var(--lf-text-sm);
  }
  .prose :global(th),
  .prose :global(td) {
    padding: 5px 10px;
    border: 1px solid var(--lf-border);
    text-align: left;
    vertical-align: top;
  }
  .prose :global(th) {
    background: var(--lf-bg);
  }
  .prose :global(code) {
    padding: 0 4px;
    border-radius: 4px;
    background: var(--lf-bg);
    font-size: 0.9em;
  }
  .editor {
    width: 100%;
    padding: 12px 14px;
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    color: var(--lf-text);
    font-family: var(--lf-font-mono, ui-monospace, monospace);
    font-size: 0.9rem;
    line-height: 1.55;
    resize: vertical;
  }
  .edit-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
  }
  .hint {
    flex: 1;
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .grow {
    flex: 1;
  }
  .new h3,
  .mentions h3 {
    margin: 0 0 6px;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .target {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .target select {
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
  }
  .add {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: var(--read);
    width: 100%;
    margin: 0 auto var(--lf-space-6, 32px);
    padding: 10px;
    border: 1px dashed var(--lf-border);
    border-radius: 12px;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .add:hover {
    color: var(--lf-text);
    border-color: var(--lf-accent);
  }
  .mentions {
    max-width: var(--read);
    margin: 0 auto;
    padding-top: var(--lf-space-4);
    border-top: 1px solid var(--lf-border);
  }
  .mentions ul {
    display: grid;
    gap: var(--lf-space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .m-where {
    margin: 0 0 2px;
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .m-text {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    line-height: 1.55;
  }
  .m-text :global(p),
  .m-text :global(ul),
  .m-text :global(ol) {
    margin: 0;
  }
  .m-text :global(ul),
  .m-text :global(ol) {
    padding-left: 1.2em;
  }
  .m-text :global(table) {
    border-collapse: collapse;
  }
  .m-text :global(th),
  .m-text :global(td) {
    padding: 2px 8px;
    border: 1px solid var(--lf-border);
    text-align: left;
  }
  .muted {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .error {
    max-width: var(--read);
    margin: 0 auto var(--lf-space-3);
    color: var(--lf-danger, #b3261e);
    font-size: var(--lf-text-sm);
  }
  @media (max-width: 860px) {
    .toc {
      display: none;
    }
    .head {
      grid-template-columns: auto minmax(0, 1fr);
      padding: var(--lf-space-3) var(--lf-space-4);
    }
    .head-actions {
      grid-column: 1 / -1;
      flex-wrap: wrap;
    }
    .body {
      padding: var(--lf-space-3) var(--lf-space-4) var(--lf-space-6, 32px);
    }
    .dossier {
      inset: var(--lf-space-4) 0 0;
      border-radius: var(--lf-radius-xl) var(--lf-radius-xl) 0 0;
    }
  }
</style>
