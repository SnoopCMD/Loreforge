<script lang="ts">
  import { flip } from "svelte/animate";
  import { fade, fly, slide } from "svelte/transition";
  import {
    ApiError,
    deleteBible,
    importBibleFile,
    importBibleMarkdown,
    listBibles,
    renameBible,
    type BibleCard,
  } from "../lib/api";
  import { legacy } from "../lib/router.svelte";
  import Button from "../lib/ui/Button.svelte";
  import CoverArt from "../lib/ui/CoverArt.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import UniverseCard from "../lib/ui/UniverseCard.svelte";

  // Bibliothèque : tous les univers, recherche, import, renommer, supprimer.
  // L'atelier d'une bible reste sur l'interface actuelle jusqu'à R1.
  let bibles = $state<BibleCard[] | null>(null);
  let loadError = $state<string | null>(null);
  let query = $state("");
  let highlight = $state<string | null>(null);

  async function load() {
    try {
      bibles = await listBibles();
      loadError = null;
    } catch (err) {
      loadError = err instanceof ApiError ? err.message : "Chargement impossible.";
    }
  }
  void load();

  const normalize = (s: string) =>
    s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const visible = $derived(
    (bibles ?? []).filter((b) => normalize(b.title).includes(normalize(query.trim()))),
  );

  // ── Import ──────────────────────────────────────────────────────────────
  let importOpen = $state(false);
  let importMode = $state<"file" | "paste">("file");
  let pasted = $state("");
  let importTitle = $state("");
  let dragging = $state(false);
  let importing = $state(false);
  let importError = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement>();

  const ACCEPT = ".md,.markdown,.txt,.zip,.pdf,.docx";

  async function runImport(task: () => Promise<{ id: string }>) {
    importing = true;
    importError = null;
    try {
      const created = await task();
      await load();
      importOpen = false;
      pasted = "";
      importTitle = "";
      highlight = created.id;
      setTimeout(() => (highlight = null), 2600);
    } catch (err) {
      importError = err instanceof ApiError ? err.message : "L'import a échoué.";
    } finally {
      importing = false;
    }
  }

  function onFiles(files: FileList | null | undefined) {
    const file = files?.[0];
    if (file) void runImport(() => importBibleFile(file, importTitle.trim() || undefined));
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    onFiles(e.dataTransfer?.files);
  }

  // ── Renommer / supprimer (sur la carte) ─────────────────────────────────
  let editing = $state<string | null>(null);
  let draftTitle = $state("");
  let confirming = $state<string | null>(null);
  let rowError = $state<{ id: string; message: string } | null>(null);

  function startRename(b: BibleCard) {
    editing = b.id;
    draftTitle = b.title;
    confirming = null;
    rowError = null;
  }

  async function saveRename(b: BibleCard) {
    const title = draftTitle.trim();
    if (!title || title === b.title) {
      editing = null;
      return;
    }
    try {
      await renameBible(b.id, title);
      b.title = title;
      editing = null;
    } catch (err) {
      rowError = { id: b.id, message: err instanceof ApiError ? err.message : "Échec du renommage." };
    }
  }

  async function confirmDelete(b: BibleCard) {
    try {
      await deleteBible(b.id);
      bibles = (bibles ?? []).filter((x) => x.id !== b.id);
      confirming = null;
    } catch (err) {
      rowError = { id: b.id, message: err instanceof ApiError ? err.message : "Échec de la suppression." };
    }
  }

  function autofocus(node: HTMLInputElement) {
    node.focus();
    node.select();
  }
</script>

<div class="library">
  <header class="head">
    <div>
      <Eyebrow text="Bibliothèque" />
      <h1>Vos univers</h1>
    </div>
    <div class="tools">
      <label class="search">
        <Icon name="search" size={18} />
        <span class="visually-hidden">Rechercher un univers</span>
        <input type="search" placeholder="Rechercher…" bind:value={query} />
      </label>
      <Button onclick={() => (importOpen = !importOpen)} aria-expanded={importOpen}>
        <Icon name={importOpen ? "close" : "plus"} size={18} />
        {importOpen ? "Fermer" : "Nouvelle bible"}
      </Button>
    </div>
  </header>

  {#if importOpen}
    <section class="import" transition:slide={{ duration: 320 }}>
      <div class="import-inner">
        <div class="modes" role="tablist" aria-label="Source de la bible">
          <button role="tab" aria-selected={importMode === "file"} class:on={importMode === "file"} onclick={() => (importMode = "file")}>
            Importer un fichier
          </button>
          <button role="tab" aria-selected={importMode === "paste"} class:on={importMode === "paste"} onclick={() => (importMode = "paste")}>
            Coller du texte
          </button>
        </div>

        <label class="title-field">
          <span>Titre <em>(facultatif — sinon tiré du document)</em></span>
          <input type="text" bind:value={importTitle} placeholder="Les Marches grises" maxlength={200} />
        </label>

        {#if importMode === "file"}
          <button
            class="drop"
            class:dragging
            disabled={importing}
            onclick={() => fileInput?.click()}
            ondragover={(e) => (e.preventDefault(), (dragging = true))}
            ondragleave={() => (dragging = false)}
            ondrop={onDrop}
          >
            <span class="drop-icon"><Icon name="upload" size={26} /></span>
            <span class="drop-title">{importing ? "Import en cours…" : "Déposez votre bible ici"}</span>
            <span class="drop-text">ou cliquez pour choisir · Markdown, texte, export Notion (.zip), PDF, Word</span>
          </button>
          <input
            bind:this={fileInput}
            class="visually-hidden"
            type="file"
            accept={ACCEPT}
            onchange={(e) => onFiles((e.currentTarget as HTMLInputElement).files)}
          />
        {:else}
          <textarea bind:value={pasted} rows="8" placeholder={"# Mon univers\n\n## Cosmologie\n…"}></textarea>
          <div class="paste-actions">
            <Button disabled={importing || !pasted.trim()} onclick={() => runImport(() => importBibleMarkdown(pasted, importTitle.trim() || undefined))}>
              {importing ? "Import en cours…" : "Créer la bible"}
            </Button>
          </div>
        {/if}

        {#if importError}<p class="error" role="alert">{importError}</p>{/if}
      </div>
    </section>
  {/if}

  {#if loadError}
    <p class="error">{loadError}</p>
  {:else if bibles === null}
    <div class="grid">
      {#each [0, 1, 2, 3, 4, 5] as i (i)}<div class="skeleton" aria-hidden="true"></div>{/each}
    </div>
  {:else if bibles.length === 0}
    <div class="empty" in:fade>
      <div class="empty-art"><CoverArt seed="empty-library" /></div>
      <h2>Une bibliothèque encore vierge.</h2>
      <p>Importez la bible d'un univers — ou collez simplement quelques pages — pour commencer.</p>
      <Button onclick={() => (importOpen = true)}><Icon name="plus" size={18} /> Nouvelle bible</Button>
    </div>
  {:else}
    {#if visible.length === 0}
      <p class="none">Aucun univers ne correspond à « {query} ».</p>
    {/if}
    <div class="grid">
      {#each visible as bible, i (bible.id)}
        <div class="cell" animate:flip={{ duration: 360 }} in:fly={{ y: 16, duration: 420, delay: Math.min(i, 8) * 50 }} out:fade={{ duration: 180 }}>
          <UniverseCard {bible} href={legacy(`/bible/${bible.id}`)} highlight={highlight === bible.id}>
            {#snippet footer()}
              {#if editing === bible.id}
                <form class="rename" onsubmit={(e) => (e.preventDefault(), saveRename(bible))}>
                  <input
                    use:autofocus
                    bind:value={draftTitle}
                    maxlength={200}
                    aria-label="Nouveau titre"
                    onkeydown={(e) => e.key === "Escape" && (editing = null)}
                  />
                  <Button size="sm" type="submit">OK</Button>
                </form>
              {:else if confirming === bible.id}
                <div class="confirm" in:fade={{ duration: 150 }}>
                  <span>Supprimer définitivement ?</span>
                  <Button size="sm" variant="ghost" onclick={() => (confirming = null)}>Annuler</Button>
                  <Button size="sm" variant="danger" onclick={() => confirmDelete(bible)}>Supprimer</Button>
                </div>
              {:else}
                <div class="row-actions">
                  <Button size="sm" variant="secondary" href={legacy(`/bible/${bible.id}`)}>Ouvrir l'atelier</Button>
                  <span class="spacer"></span>
                  <Button size="sm" variant="ghost" onclick={() => startRename(bible)} aria-label="Renommer {bible.title}">
                    <Icon name="edit" size={16} />
                  </Button>
                  <Button size="sm" variant="ghost" onclick={() => ((confirming = bible.id), (editing = null))} aria-label="Supprimer {bible.title}">
                    <Icon name="trash" size={16} />
                  </Button>
                </div>
              {/if}
              {#if rowError?.id === bible.id}<p class="error small">{rowError.message}</p>{/if}
            {/snippet}
          </UniverseCard>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .library {
    max-width: 1180px;
    margin: 0 auto;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-16);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--lf-space-6);
  }
  h1 {
    margin-top: var(--lf-space-3);
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-3xl);
    line-height: 1;
    letter-spacing: -0.015em;
  }
  .tools {
    display: flex;
    gap: var(--lf-space-3);
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    height: 2.5rem;
    padding: 0 var(--lf-space-3);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    color: var(--lf-text-faint);
    transition: border-color var(--lf-dur-fast) var(--lf-ease);
  }
  .search:focus-within {
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 3px var(--lf-accent-soft);
  }
  .search input {
    width: 12rem;
    border: 0;
    background: none;
    outline: none;
    font-size: 16px;
    color: var(--lf-text);
  }

  .import {
    margin-top: var(--lf-space-8);
  }
  .import-inner {
    display: grid;
    gap: var(--lf-space-4);
    padding: var(--lf-space-6);
    background: var(--lf-surface-sunken);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-xl);
  }
  .modes {
    display: flex;
    gap: var(--lf-space-1);
  }
  .modes button {
    padding: var(--lf-space-2) var(--lf-space-4);
    border: 0;
    border-radius: var(--lf-radius-pill);
    background: none;
    font-size: var(--lf-text-sm);
    font-weight: 500;
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .modes button.on {
    background: var(--lf-text);
    color: var(--lf-surface);
  }
  .title-field {
    display: grid;
    gap: var(--lf-space-1);
    max-width: 28rem;
    font-size: var(--lf-text-sm);
    font-weight: 500;
  }
  .title-field em {
    font-style: normal;
    font-weight: 400;
    color: var(--lf-text-faint);
  }
  .title-field input,
  textarea,
  .rename input {
    padding: var(--lf-space-2) var(--lf-space-3);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    font-size: 16px;
  }
  .title-field input {
    height: 2.75rem;
  }
  textarea {
    resize: vertical;
    font-family: var(--lf-font-mono);
    font-size: 0.9rem;
    line-height: 1.6;
  }
  .title-field input:focus,
  textarea:focus,
  .rename input:focus {
    outline: none;
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 3px var(--lf-accent-soft);
  }
  .drop {
    display: grid;
    justify-items: center;
    gap: var(--lf-space-2);
    padding: var(--lf-space-10) var(--lf-space-6);
    border: 1.5px dashed var(--lf-border-strong);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
    cursor: pointer;
    transition:
      border-color var(--lf-dur-fast) var(--lf-ease),
      background var(--lf-dur-fast) var(--lf-ease),
      transform var(--lf-dur) var(--lf-ease-out);
  }
  .drop:hover,
  .drop.dragging {
    border-color: var(--lf-accent);
    background: var(--lf-surface-raised);
  }
  .drop.dragging {
    transform: scale(1.01);
  }
  .drop-icon {
    display: grid;
    place-items: center;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    background: var(--lf-accent-soft);
    color: var(--lf-accent);
  }
  .drop-title {
    font-family: var(--lf-font-display);
    font-size: 1.5rem;
  }
  .drop-text {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-faint);
  }
  .paste-actions {
    display: flex;
    justify-content: flex-end;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
    gap: var(--lf-space-5);
    margin-top: var(--lf-space-10);
  }
  .cell {
    display: grid;
  }
  .row-actions,
  .confirm,
  .rename {
    display: flex;
    align-items: center;
    gap: var(--lf-space-1);
  }
  .spacer {
    flex: 1;
  }
  .confirm span {
    flex: 1;
    font-size: var(--lf-text-sm);
    color: var(--lf-danger);
  }
  .rename input {
    flex: 1;
    min-width: 0;
    height: 2rem;
  }
  .error {
    margin-top: var(--lf-space-4);
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  .error.small {
    margin-top: var(--lf-space-2);
    font-size: var(--lf-text-xs);
  }
  .none {
    margin-top: var(--lf-space-8);
    color: var(--lf-text-dim);
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: var(--lf-space-4);
    max-width: 30rem;
    margin: var(--lf-space-12) auto 0;
    text-align: center;
  }
  .empty-art {
    width: 220px;
    height: 140px;
    overflow: hidden;
    border-radius: var(--lf-radius-lg);
    border: 1px solid var(--lf-border);
    box-shadow: var(--lf-shadow);
    transform: rotate(-2deg);
  }
  .empty h2 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-2xl);
  }
  .empty p {
    color: var(--lf-text-dim);
  }
  .skeleton {
    height: 290px;
    border-radius: var(--lf-radius-lg);
    background: linear-gradient(
      100deg,
      var(--lf-surface-sunken) 30%,
      var(--lf-surface-raised) 50%,
      var(--lf-surface-sunken) 70%
    );
    background-size: 300% 100%;
    animation: shimmer 1.4s linear infinite;
  }
  @keyframes shimmer {
    to {
      background-position: -150% 0;
    }
  }

  @media (max-width: 600px) {
    .library {
      padding: var(--lf-space-6) var(--lf-space-4) var(--lf-space-12);
    }
    .tools {
      width: 100%;
    }
    .search {
      flex: 1;
    }
    .search input {
      width: 100%;
    }
  }
</style>
