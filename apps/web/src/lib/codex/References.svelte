<script lang="ts">
  import { fade } from "svelte/transition";
  import {
    addMoodboardFile,
    addMoodboardUrl,
    addMoodboardZip,
    analyzeMoodboard,
    ApiError,
    createMoodboard,
    deleteMoodboard,
    deleteMoodboardImage,
    entryImageFromReference,
    listMoodboards,
    setArtStyle,
    setUniverseTheme,
    updateMoodboard,
    updateMoodboardImage,
    type CodexEntry,
    type Moodboard,
    type MoodboardImage,
    type Palette,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { KIND_LOOK } from "./kinds";

  // Galerie de références (R5, reprise de la v1) : des tableaux d'images qui
  // disent à quoi ressemble l'univers. On les rattache aux fiches du codex
  // (« ce visage, c'est Maëlle »), et l'analyse d'un tableau en tire une
  // lecture d'ambiance — que le MJ reçoit — et des palettes, dont l'une peut
  // devenir le thème de l'univers.
  let {
    bibleId,
    boards,
    entries,
    theme,
    artStyle,
    onboards,
    ontheme,
    onstyle,
    onsaved,
    onselect,
  }: {
    bibleId: string;
    boards: Moodboard[];
    entries: CodexEntry[];
    theme: Palette | null;
    artStyle: string | null;
    onboards: (boards: Moodboard[]) => void;
    ontheme: (theme: Palette | null) => void;
    onstyle: (style: string | null) => void;
    onsaved: (entry: CodexEntry) => void;
    onselect: (entryId: string) => void;
  } = $props();

  // Les tableaux arrivent après l'ouverture du volet : sans choix, le premier.
  let currentId = $state<string | null>(null);
  const board = $derived(boards.find((b) => b.id === currentId) ?? boards[0] ?? null);
  const byId = $derived(new Map(entries.map((e) => [e.id, e])));
  const sortedEntries = $derived([...entries].sort((a, b) => a.name.localeCompare(b.name, "fr")));

  let error = $state<string | null>(null);
  let busy = $state<string | null>(null);

  function patchBoard(id: string, change: (b: Moodboard) => Moodboard) {
    onboards(boards.map((b) => (b.id === id ? change(b) : b)));
  }
  async function attempt<T>(what: string, task: () => Promise<T>, fallback: string): Promise<T | undefined> {
    busy = what;
    error = null;
    try {
      return await task();
    } catch (err) {
      error = err instanceof ApiError ? err.message : fallback;
    } finally {
      busy = null;
    }
  }

  // ── Tableaux ──
  let newTitle = $state("");
  let creating = $state(false);
  async function create(e: SubmitEvent) {
    e.preventDefault();
    const made = await attempt("create", () => createMoodboard(bibleId, newTitle.trim() || "Nouveau tableau"), "Le tableau n'a pas pu être créé.");
    if (!made) return;
    onboards([...boards, made]);
    currentId = made.id;
    newTitle = "";
    creating = false;
  }

  async function saveMeta(field: "title" | "note", value: string) {
    if (!board) return;
    const before = field === "title" ? board.title : (board.note ?? "");
    if (value.trim() === before.trim()) return;
    if (field === "title" && !value.trim()) return;
    const id = board.id;
    const saved = await attempt("meta", () => updateMoodboard(bibleId, id, { [field]: value }), "Le tableau n'a pas pu être enregistré.");
    if (saved) patchBoard(id, () => saved);
  }

  let confirmDelete = $state(false);
  async function removeBoard() {
    if (!board) return;
    const id = board.id;
    const ok = await attempt("delete", () => deleteMoodboard(bibleId, id), "Le tableau n'a pas pu être supprimé.");
    if (!ok) return;
    const rest = boards.filter((b) => b.id !== id);
    onboards(rest);
    currentId = rest[0]?.id ?? null;
    confirmDelete = false;
  }

  // ── Images : fichiers, archive .zip, adresse ──
  let url = $state("");
  let dragging = $state(false);
  let progress = $state<string | null>(null);

  async function addFiles(files: FileList | File[] | null | undefined) {
    if (!board || !files?.length) return;
    const id = board.id;
    error = null;
    const list = [...files];
    busy = "upload";
    try {
      let n = 0;
      for (const file of list) {
        n++;
        progress = list.length > 1 ? `Envoi ${n}/${list.length}…` : "Envoi…";
        if (file.name.toLowerCase().endsWith(".zip") || file.type.includes("zip")) {
          const r = await addMoodboardZip(bibleId, id, file);
          if (r.skipped || r.over_quota) {
            error = `${r.added} image${r.added > 1 ? "s" : ""} importée${r.added > 1 ? "s" : ""}${r.skipped ? `, ${r.skipped} fichier${r.skipped > 1 ? "s" : ""} ignoré${r.skipped > 1 ? "s" : ""}` : ""}${r.over_quota ? `, ${r.over_quota} au-delà de la limite du tableau` : ""}.`;
          }
          onboards(await listMoodboards(bibleId));
        } else {
          const img = await addMoodboardFile(bibleId, id, file);
          patchBoard(id, (b) => ({ ...b, images: [...b.images, img] }));
        }
      }
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'image n'a pas pu être ajoutée.";
    } finally {
      busy = null;
      progress = null;
    }
  }

  async function addUrl(e: SubmitEvent) {
    e.preventDefault();
    if (!board || !url.trim()) return;
    const id = board.id;
    const img = await attempt("url", () => addMoodboardUrl(bibleId, id, url.trim()), "L'image n'a pas pu être importée.");
    if (!img) return;
    patchBoard(id, (b) => ({ ...b, images: [...b.images, img] }));
    url = "";
  }

  function pickFiles() {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/png,image/jpeg,image/gif,image/webp,.zip,application/zip";
    input.onchange = () => void addFiles(input.files);
    input.click();
  }

  async function patchImage(img: MoodboardImage, patch: { caption?: string; entry_ids?: string[] }) {
    if (!board) return;
    const id = board.id;
    const saved = await attempt(img.id, () => updateMoodboardImage(bibleId, id, img.id, patch), "L'image n'a pas pu être modifiée.");
    if (saved) patchBoard(id, (b) => ({ ...b, images: b.images.map((i) => (i.id === img.id ? saved : i)) }));
  }
  async function removeImage(img: MoodboardImage) {
    if (!board) return;
    const id = board.id;
    const ok = await attempt(img.id, () => deleteMoodboardImage(bibleId, id, img.id), "L'image n'a pas pu être retirée.");
    if (ok) patchBoard(id, (b) => ({ ...b, images: b.images.filter((i) => i.id !== img.id) }));
  }
  function link(img: MoodboardImage, entryId: string) {
    if (!entryId || img.entry_ids.includes(entryId)) return;
    void patchImage(img, { entry_ids: [...img.entry_ids, entryId] });
  }
  function unlink(img: MoodboardImage, entryId: string) {
    void patchImage(img, { entry_ids: img.entry_ids.filter((x) => x !== entryId) });
  }
  async function useAsEntryImage(img: MoodboardImage, entry: CodexEntry) {
    const saved = await attempt(img.id, () => entryImageFromReference(bibleId, entry.id, img.id), "L'image n'a pas pu être posée sur la fiche.");
    if (saved) {
      onsaved(saved);
      flash = `Image de « ${entry.name} » mise à jour.`;
      setTimeout(() => (flash = null), 2200);
    }
  }
  let flash = $state<string | null>(null);

  // ── Analyse d'ambiance, palettes, thème ──
  async function analyze() {
    if (!board) return;
    const id = board.id;
    const r = await attempt("analyze", () => analyzeMoodboard(bibleId, id), "L'analyse d'ambiance a échoué.");
    if (r) patchBoard(id, (b) => ({ ...b, analysis_md: r.analysis_md, palettes: r.palettes, analyzed_at: r.analyzed_at }));
  }
  const sameTheme = (p: Palette) => !!theme && theme.name === p.name && theme.colors.void === p.colors.void;
  async function adopt(p: Palette | null) {
    const t = await attempt("theme", () => setUniverseTheme(bibleId, p), "Le thème n'a pas pu être enregistré.");
    if (t !== undefined) ontheme(t);
  }

  /** Markdown minimal de l'analyse : paragraphes, listes, gras, italique. */
  function md(text: string): string {
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const inline = (s: string) =>
      esc(s)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/\*(.+?)\*/g, "<em>$1</em>");
    return text
      .trim()
      .split(/\n{2,}/)
      .map((block) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*[-*] /.test(l))) {
          return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*] /, ""))}</li>`).join("")}</ul>`;
        }
        if (/^#{2,4} /.test(block)) return `<h4>${inline(block.replace(/^#+ /, ""))}</h4>`;
        return `<p>${inline(block.replace(/\n/g, " "))}</p>`;
      })
      .join("");
  }

  // ── Style visuel (images générées des fiches et peinture de la carte) ──
  // svelte-ignore state_referenced_locally
  let styleDraft = $state(artStyle ?? "");
  const styleDirty = $derived(styleDraft.trim() !== (artStyle ?? ""));
  async function saveStyle() {
    if (!styleDirty) return;
    const saved = await attempt("style", () => setArtStyle(bibleId, styleDraft), "Le style n'a pas pu être enregistré.");
    if (saved !== undefined) {
      styleDraft = saved ?? "";
      onstyle(saved);
    }
  }

  const swatchOrder = ["void", "nebula", "line", "arcane", "spirit", "ember", "parchment_dim", "parchment"] as const;
</script>

<div class="refs">
  <header class="intro">
    <p>
      Réunissez des images qui disent à quoi ressemble l'univers. Rattachez-les aux fiches, puis faites lire un
      tableau : son ambiance guide le MJ, et ses palettes peuvent devenir le thème de l'univers.
    </p>
    {#if theme}
      <div class="theme-pill" transition:fade={{ duration: 150 }}>
        <span class="mini-swatches">
          {#each swatchOrder as k (k)}<span style="background: {theme.colors[k]}"></span>{/each}
        </span>
        <span>Thème de l'univers : <strong>{theme.name}</strong></span>
        <button type="button" class="link-btn" onclick={() => adopt(null)} disabled={busy === "theme"}>Retirer</button>
      </div>
    {/if}
  </header>

  {#if error}<p class="error" role="alert" transition:fade={{ duration: 150 }}>{error}</p>{/if}
  {#if flash}<p class="flash" transition:fade={{ duration: 150 }}><Icon name="check" size={14} /> {flash}</p>{/if}

  <div class="layout">
    <nav class="boards" aria-label="Tableaux de références">
      {#each boards as b (b.id)}
        <button type="button" class="board-btn" class:on={b.id === board?.id} onclick={() => (currentId = b.id)}>
          <span class="mosaic">
            {#each b.images.slice(0, 4) as img (img.id)}<img src={img.url} alt="" loading="lazy" />{/each}
            {#if !b.images.length}<span class="mosaic-empty"><Icon name="image" size={16} /></span>{/if}
          </span>
          <span class="board-meta">
            <span class="board-title">{b.title}</span>
            <span class="board-sub">
              {b.images.length} image{b.images.length > 1 ? "s" : ""}{#if b.analyzed_at} · lu{/if}
            </span>
          </span>
        </button>
      {/each}
      {#if creating}
        <form class="new-board" onsubmit={create}>
          <!-- svelte-ignore a11y_autofocus -->
          <input bind:value={newTitle} placeholder="Titre du tableau" maxlength="120" autofocus />
          <div class="row">
            <Button size="sm" type="submit" disabled={busy === "create"}>Créer</Button>
            <Button size="sm" variant="ghost" onclick={() => (creating = false)}>Annuler</Button>
          </div>
        </form>
      {:else}
        <button type="button" class="add-board" onclick={() => (creating = true)}>
          <Icon name="plus" size={15} /> Nouveau tableau
        </button>
      {/if}
    </nav>

    {#if board}
      {#key board.id}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <section
          class="board"
          class:dragging
          ondragover={(e) => {
            if (!e.dataTransfer?.types.includes("Files")) return;
            e.preventDefault();
            dragging = true;
          }}
          ondragleave={(e) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dragging = false;
          }}
          ondrop={(e) => {
            e.preventDefault();
            dragging = false;
            void addFiles(e.dataTransfer?.files);
          }}
        >
          <div class="board-head">
            <input
              class="title"
              value={board.title}
              maxlength="120"
              aria-label="Titre du tableau"
              onblur={(e) => saveMeta("title", e.currentTarget.value)}
              onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            {#if confirmDelete}
              <span class="confirm">Supprimer le tableau et ses {board.images.length} images ?</span>
              <Button size="sm" variant="danger" onclick={removeBoard} disabled={busy === "delete"}>Supprimer</Button>
              <Button size="sm" variant="ghost" onclick={() => (confirmDelete = false)}>Annuler</Button>
            {:else}
              <button type="button" class="icon-btn" aria-label="Supprimer le tableau" title="Supprimer le tableau" onclick={() => (confirmDelete = true)}>
                <Icon name="trash" size={16} />
              </button>
            {/if}
          </div>
          <textarea
            class="note"
            rows="2"
            maxlength="1000"
            placeholder="Intention : ce que ces images doivent dire de l'univers (guide l'analyse)…"
            value={board.note ?? ""}
            onblur={(e) => saveMeta("note", e.currentTarget.value)}
          ></textarea>

          <div class="add-bar">
            <Button size="sm" variant="secondary" onclick={pickFiles} disabled={busy === "upload"}>
              <Icon name="upload" size={15} /> {progress ?? "Importer des images"}
            </Button>
            <form class="url-form" onsubmit={addUrl}>
              <input type="url" bind:value={url} placeholder="ou collez l'adresse d'une image" aria-label="Adresse d'une image" />
              <Button size="sm" variant="ghost" type="submit" disabled={!url.trim() || busy === "url"}>Ajouter</Button>
            </form>
          </div>

          {#if board.images.length}
            <div class="images">
              {#each board.images as img (img.id)}
                {@const unlinked = sortedEntries.filter((e) => !img.entry_ids.includes(e.id))}
                <figure class="ref" class:busy={busy === img.id}>
                  <div class="ref-art">
                    <img src={img.url} alt={img.caption ?? ""} loading="lazy" />
                    <button type="button" class="ref-del" aria-label="Retirer l'image" title="Retirer l'image" onclick={() => removeImage(img)}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                  <input
                    class="caption"
                    value={img.caption ?? ""}
                    placeholder="Légende…"
                    maxlength="200"
                    aria-label="Légende"
                    onblur={(e) => e.currentTarget.value.trim() !== (img.caption ?? "") && patchImage(img, { caption: e.currentTarget.value })}
                    onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                  />
                  <div class="tags">
                    {#each img.entry_ids as eid (eid)}
                      {@const entry = byId.get(eid)}
                      {#if entry}
                        <span class="tag" style="--tint: {KIND_LOOK[entry.kind].tint}">
                          <button type="button" class="tag-name" onclick={() => onselect(entry.id)} title="Ouvrir la fiche">
                            <Icon name={KIND_LOOK[entry.kind].icon} size={12} />
                            {entry.name}
                          </button>
                          <button type="button" class="tag-act" title="En faire l'image de la fiche" aria-label="En faire l'image de {entry.name}" onclick={() => useAsEntryImage(img, entry)}>
                            <Icon name="image" size={12} />
                          </button>
                          <button type="button" class="tag-act" title="Détacher" aria-label="Détacher {entry.name}" onclick={() => unlink(img, entry.id)}>
                            <Icon name="close" size={12} />
                          </button>
                        </span>
                      {/if}
                    {/each}
                    {#if unlinked.length}
                      <select
                        class="tag-add"
                        aria-label="Rattacher à une fiche"
                        onchange={(e) => {
                          link(img, e.currentTarget.value);
                          e.currentTarget.value = "";
                        }}
                      >
                        <option value="">+ Fiche…</option>
                        {#each unlinked as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
                      </select>
                    {/if}
                  </div>
                </figure>
              {/each}
            </div>
          {:else}
            <div class="drop-hint">
              <Icon name="image" size={26} />
              <p>Déposez ici des images ou une archive .zip.</p>
            </div>
          {/if}

          <section class="mood">
            <div class="mood-head">
              <h3><Icon name="palette" size={17} /> Ambiance</h3>
              <Button size="sm" variant={board.analyzed_at ? "ghost" : "primary"} onclick={analyze} disabled={!board.images.length || busy === "analyze"}>
                <Icon name="sparkle" size={15} />
                {busy === "analyze" ? "Lecture du tableau…" : board.analyzed_at ? "Relire" : "Analyser l'ambiance"}
              </Button>
            </div>
            {#if busy === "analyze"}
              <p class="hint">Les huit premières images sont lues ensemble : comptez une à deux minutes.</p>
            {:else if board.analysis_md}
              <div class="analysis">{@html md(board.analysis_md)}</div>
              {#if board.palettes.length}
                <div class="palettes">
                  {#each board.palettes as p (p.name)}
                    <article class="palette" style="--bg: {p.colors.void}; --panel: {p.colors.nebula}; --ink: {p.colors.parchment}; --dim: {p.colors.parchment_dim}; --acc: {p.colors.arcane}; --live: {p.colors.spirit}; --line: {p.colors.line}">
                      <div class="palette-preview">
                        <span class="pp-title">{p.name}</span>
                        <span class="pp-mood">{p.mood}</span>
                        <span class="pp-btn">Action</span>
                      </div>
                      <div class="swatches">
                        {#each swatchOrder as k (k)}<span style="background: {p.colors[k]}" title={k}></span>{/each}
                      </div>
                      {#if sameTheme(p)}
                        <p class="adopted"><Icon name="check" size={14} /> Thème de l'univers</p>
                      {:else}
                        <Button size="sm" variant="secondary" onclick={() => adopt(p)} disabled={busy === "theme"}>
                          Adopter comme thème
                        </Button>
                      {/if}
                    </article>
                  {/each}
                </div>
              {/if}
            {:else}
              <p class="hint">
                L'analyse lit le tableau comme un tout : lumière, matières, époque, émotion. Le MJ en tient compte, et
                elle propose des palettes pour le thème de l'univers.
              </p>
            {/if}
          </section>
        </section>
      {/key}
    {:else}
      <section class="board empty-board">
        <Icon name="image" size={30} />
        <p>Créez un premier tableau : portraits, paysages, matières, tout ce qui donne le ton de l'univers.</p>
        <Button size="sm" onclick={() => (creating = true)}><Icon name="plus" size={15} /> Nouveau tableau</Button>
      </section>
    {/if}
  </div>

  <section class="style-card">
    <label for="art-style">Style des images générées</label>
    <p>Repris quand vous générez l'image d'une fiche ou peignez la carte. Vide : style illustré neutre.</p>
    <div class="row">
      <input
        id="art-style"
        bind:value={styleDraft}
        maxlength="300"
        placeholder="ex. aquarelle douce, encre fine, tons pastel"
        onkeydown={(e) => e.key === "Enter" && saveStyle()}
      />
      <Button size="sm" onclick={saveStyle} disabled={!styleDirty || busy === "style"}>Enregistrer</Button>
    </div>
  </section>
</div>

<style>
  .refs {
    display: grid;
    gap: var(--lf-space-4);
  }
  .intro {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-3);
  }
  .intro p {
    margin: 0;
    max-width: 62ch;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .theme-pill {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    font-size: var(--lf-text-sm);
  }
  .mini-swatches {
    display: inline-flex;
    border-radius: 4px;
    overflow: hidden;
  }
  .mini-swatches span {
    width: 10px;
    height: 16px;
  }
  .link-btn {
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .error,
  .flash {
    margin: 0;
    font-size: var(--lf-text-sm);
  }
  .error {
    color: var(--lf-danger, #b3261e);
  }
  .flash {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--lf-accent);
  }
  .layout {
    display: grid;
    grid-template-columns: 230px minmax(0, 1fr);
    gap: var(--lf-space-4);
    align-items: start;
  }
  @media (max-width: 760px) {
    .layout {
      grid-template-columns: 1fr;
    }
    .boards {
      display: flex !important;
      overflow-x: auto;
    }
    .board-btn,
    .add-board,
    .new-board {
      flex: none;
      width: 200px;
    }
  }
  .boards {
    display: grid;
    gap: 6px;
  }
  .board-btn {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px;
    border-radius: var(--lf-radius-md, 10px);
    border: 1px solid transparent;
    background: none;
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .board-btn:hover {
    background: var(--lf-surface);
  }
  .board-btn.on {
    border-color: var(--lf-border);
    background: var(--lf-surface);
  }
  .mosaic {
    flex: none;
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 48px;
    height: 48px;
    gap: 1px;
    overflow: hidden;
    border-radius: 8px;
    background: var(--lf-border);
  }
  .mosaic img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .mosaic-empty {
    grid-column: 1 / -1;
    grid-row: 1 / 3;
    display: grid;
    place-items: center;
    color: var(--lf-text-dim);
    background: var(--lf-surface);
  }
  .board-meta {
    display: grid;
    min-width: 0;
  }
  .board-title {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .board-sub {
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .add-board {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 10px;
    border-radius: var(--lf-radius-md, 10px);
    border: 1px dashed var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .add-board:hover {
    color: var(--lf-text);
  }
  .new-board {
    display: grid;
    gap: 6px;
  }
  .new-board input,
  .url-form input,
  .style-card input,
  .note,
  .title {
    min-width: 0;
    padding: 7px 10px;
    border-radius: var(--lf-radius-md, 10px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
  }
  .row {
    display: flex;
    gap: 6px;
  }
  .board {
    display: grid;
    gap: var(--lf-space-3);
    padding: var(--lf-space-4);
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    transition: border-color 0.15s;
  }
  .board.dragging {
    border-color: var(--lf-accent);
    border-style: dashed;
  }
  .empty-board {
    justify-items: center;
    text-align: center;
    color: var(--lf-text-dim);
    padding: var(--lf-space-6, 40px);
  }
  .board-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .title {
    flex: 1;
    border-color: transparent;
    background: none;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .title:hover,
  .title:focus {
    border-color: var(--lf-border);
    background: var(--lf-bg);
  }
  .confirm {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .note {
    resize: vertical;
    font-size: var(--lf-text-sm);
  }
  .add-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .url-form {
    flex: 1;
    display: flex;
    gap: 6px;
    min-width: 220px;
  }
  .url-form input {
    flex: 1;
  }
  .images {
    columns: 200px;
    column-gap: var(--lf-space-3);
  }
  .ref {
    break-inside: avoid;
    display: grid;
    gap: 6px;
    margin: 0 0 var(--lf-space-3);
    padding: 6px;
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    transition: opacity 0.15s;
  }
  .ref.busy {
    opacity: 0.6;
  }
  .ref-art {
    position: relative;
    overflow: hidden;
    border-radius: 8px;
  }
  .ref-art img {
    display: block;
    width: 100%;
    height: auto;
  }
  .ref-del {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    border: 0;
    background: rgb(0 0 0 / 0.55);
    color: #fff;
    opacity: 0;
    cursor: pointer;
    transition: opacity 0.15s;
  }
  .ref:hover .ref-del,
  .ref-del:focus-visible {
    opacity: 1;
  }
  .caption {
    padding: 2px 4px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-sm);
  }
  .caption:hover,
  .caption:focus {
    border-color: var(--lf-border);
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .tag {
    display: inline-flex;
    align-items: center;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--tint) 50%, transparent);
    background: color-mix(in srgb, var(--tint) 12%, transparent);
    overflow: hidden;
  }
  .tag-name,
  .tag-act {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
    border: 0;
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .tag-act {
    padding: 2px 4px;
    color: var(--lf-text-dim);
  }
  .tag-act:hover {
    color: var(--lf-text);
  }
  .tag-add {
    max-width: 120px;
    padding: 2px 6px;
    border-radius: 999px;
    border: 1px dashed var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .drop-hint {
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: var(--lf-space-5, 28px);
    border: 1.5px dashed var(--lf-border);
    border-radius: var(--lf-radius-md, 12px);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .drop-hint p {
    margin: 0;
  }
  .mood {
    display: grid;
    gap: var(--lf-space-2);
    padding-top: var(--lf-space-3);
    border-top: 1px solid var(--lf-border);
  }
  .mood-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .mood-head h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .hint {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .analysis {
    font-size: var(--lf-text-sm);
    line-height: 1.6;
  }
  .analysis :global(p) {
    margin: 0 0 0.7em;
  }
  .analysis :global(ul) {
    margin: 0 0 0.7em;
    padding-left: 1.2em;
  }
  .analysis :global(h4) {
    margin: 0.6em 0 0.3em;
  }
  .palettes {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: var(--lf-space-3);
  }
  .palette {
    display: grid;
    gap: 8px;
    padding: 8px;
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
  }
  .palette-preview {
    display: grid;
    gap: 4px;
    padding: 12px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: linear-gradient(160deg, var(--bg), var(--panel));
    color: var(--ink);
  }
  .pp-title {
    font-family: var(--lf-font-display);
    color: var(--live);
  }
  .pp-mood {
    font-size: var(--lf-text-xs);
    color: var(--dim);
  }
  .pp-btn {
    justify-self: start;
    margin-top: 4px;
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--acc);
    color: var(--ink);
    font-size: var(--lf-text-xs);
  }
  .swatches {
    display: flex;
    height: 14px;
    border-radius: 4px;
    overflow: hidden;
  }
  .swatches span {
    flex: 1;
  }
  .adopted {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-accent);
  }
  .icon-btn {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: none;
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .icon-btn:hover {
    color: var(--lf-text);
    border-color: var(--lf-border);
  }
  .style-card {
    display: grid;
    gap: 6px;
    padding: var(--lf-space-3) var(--lf-space-4);
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px dashed var(--lf-border);
  }
  .style-card label {
    font-weight: 600;
  }
  .style-card p {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .style-card input {
    flex: 1;
  }
</style>
