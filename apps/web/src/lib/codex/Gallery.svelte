<script lang="ts">
  import { onDestroy } from "svelte";
  import { fade } from "svelte/transition";
  import {
    ApiError,
    generateEntryImage,
    removeEntryImage,
    setArtStyle,
    uploadEntryImage,
    type CodexEntry,
    type CodexKind,
    type CodexKindSpec,
    type WorldMap,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { KIND_LOOK } from "./kinds";

  // Galerie d'assets (R5) : toutes les images de l'univers d'un coup d'œil.
  // Chaque fiche a sa vignette, ou une place vide à remplir : en déposant une
  // image, ou en la faisant générer (l'auteur voit l'image avant de la
  // garder). Le style visuel de l'univers s'applique à toutes les générations,
  // peinture de la carte comprise.
  let {
    bibleId,
    kinds,
    entries,
    map,
    artStyle,
    onstyle,
    onsaved,
    onselect,
    onmap,
  }: {
    bibleId: string;
    kinds: CodexKindSpec[];
    entries: CodexEntry[];
    map: WorldMap | null;
    artStyle: string | null;
    onstyle: (style: string | null) => void;
    onsaved: (entry: CodexEntry) => void;
    onselect: (entryId: string) => void;
    onmap: () => void;
  } = $props();

  // ── Style visuel ──
  // svelte-ignore state_referenced_locally
  let styleDraft = $state(artStyle ?? "");
  let styleSaving = $state(false);
  let styleSaved = $state(false);
  const styleDirty = $derived(styleDraft.trim() !== (artStyle ?? ""));
  const STYLE_IDEAS = [
    "aquarelle douce, encre fine, tons pastel",
    "peinture à l'huile sombre, clair-obscur",
    "gravure sur cuivre, sépia",
    "science-fiction rétro, néons, grain de film",
    "photographie réaliste, lumière naturelle",
  ];

  async function saveStyle() {
    if (!styleDirty || styleSaving) return;
    styleSaving = true;
    error = null;
    try {
      const saved = await setArtStyle(bibleId, styleDraft);
      styleDraft = saved ?? "";
      onstyle(saved);
      styleSaved = true;
      setTimeout(() => (styleSaved = false), 1800);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Le style n'a pas pu être enregistré.";
    } finally {
      styleSaving = false;
    }
  }

  // ── Filtres ──
  // Les fiches validées seulement : les brouillons attendent d'être revus.
  const canon = $derived(entries.filter((e) => e.status === "canon"));
  let filter = $state<CodexKind | "all" | "missing">("all");
  const missingCount = $derived(canon.filter((e) => !e.image_url).length);
  const shown = $derived(
    canon.filter((e) => (filter === "all" ? true : filter === "missing" ? !e.image_url : e.kind === filter)),
  );
  const kindsPresent = $derived(kinds.filter((k) => canon.some((e) => e.kind === k.kind)));

  // ── Une vignette : envoi, génération, aperçu à garder ou non ──
  type Busy = "upload" | "generate" | "keep" | "remove";
  let busy = $state<Record<string, Busy>>({});
  let proposals = $state<Record<string, { url: string; blob: Blob }>>({});
  let error = $state<string | null>(null);
  let dropOn = $state<string | null>(null);

  function setBusy(id: string, what: Busy | null) {
    const next = { ...busy };
    if (what) next[id] = what;
    else delete next[id];
    busy = next;
  }
  function dropProposal(id: string) {
    const p = proposals[id];
    if (!p) return;
    URL.revokeObjectURL(p.url);
    const next = { ...proposals };
    delete next[id];
    proposals = next;
  }
  onDestroy(() => Object.values(proposals).forEach((p) => URL.revokeObjectURL(p.url)));

  async function upload(entry: CodexEntry, file: File | undefined | null) {
    if (!file || busy[entry.id]) return;
    error = null;
    setBusy(entry.id, "upload");
    try {
      dropProposal(entry.id);
      onsaved(await uploadEntryImage(bibleId, entry.id, file));
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'image n'a pas pu être envoyée.";
    } finally {
      setBusy(entry.id, null);
    }
  }

  async function generate(entry: CodexEntry) {
    if (busy[entry.id]) return;
    if (styleDirty) await saveStyle();
    error = null;
    setBusy(entry.id, "generate");
    try {
      const blob = await generateEntryImage(bibleId, entry.id);
      dropProposal(entry.id);
      proposals = { ...proposals, [entry.id]: { url: URL.createObjectURL(blob), blob } };
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'image n'a pas pu être générée.";
    } finally {
      setBusy(entry.id, null);
    }
  }

  async function keep(entry: CodexEntry) {
    const p = proposals[entry.id];
    if (!p || busy[entry.id]) return;
    error = null;
    setBusy(entry.id, "keep");
    try {
      const ext = p.blob.type === "image/png" ? "png" : p.blob.type === "image/webp" ? "webp" : "jpg";
      const file = new File([p.blob], `${entry.name}.${ext}`, { type: p.blob.type || "image/jpeg" });
      onsaved(await uploadEntryImage(bibleId, entry.id, file));
      dropProposal(entry.id);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'image n'a pas pu être enregistrée.";
    } finally {
      setBusy(entry.id, null);
    }
  }

  async function remove(entry: CodexEntry) {
    if (busy[entry.id]) return;
    error = null;
    setBusy(entry.id, "remove");
    try {
      onsaved(await removeEntryImage(bibleId, entry.id));
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'image n'a pas pu être retirée.";
    } finally {
      setBusy(entry.id, null);
    }
  }

  function pick(entry: CodexEntry) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.onchange = () => void upload(entry, input.files?.[0]);
    input.click();
  }

  const kindLabel = (k: CodexKind) => kinds.find((x) => x.kind === k)?.label ?? k;
  // Vignettes carrées ; un portrait se cadre sur le visage, en haut.
  const isPortrait = (k: CodexKind) => k === "character";
</script>

<div class="gallery">
  <section class="style-card">
    <div class="style-head">
      <h3><Icon name="palette" size={17} /> Style visuel de l'univers</h3>
      <p>
        Repris par toutes les images générées : portraits, décors, objets, et la peinture de la carte. Laissez vide
        pour un style illustré neutre.
      </p>
    </div>
    <div class="style-row">
      <input
        type="text"
        maxlength="300"
        placeholder="ex. aquarelle douce, encre fine, tons pastel"
        bind:value={styleDraft}
        onkeydown={(e) => e.key === "Enter" && saveStyle()}
        aria-label="Style visuel de l'univers"
      />
      <Button size="sm" onclick={saveStyle} disabled={!styleDirty || styleSaving}>
        {#if styleSaved}<Icon name="check" size={15} /> Enregistré{:else}{styleSaving ? "…" : "Enregistrer"}{/if}
      </Button>
    </div>
    <div class="ideas">
      {#each STYLE_IDEAS as idea (idea)}
        <button type="button" onclick={() => (styleDraft = idea)}>{idea}</button>
      {/each}
    </div>
  </section>

  <div class="toolbar">
    <div class="filters" role="tablist" aria-label="Filtrer la galerie">
      <button role="tab" aria-selected={filter === "all"} class:on={filter === "all"} onclick={() => (filter = "all")}>
        Tout <span class="count">{canon.length}</span>
      </button>
      {#if missingCount}
        <button
          role="tab"
          aria-selected={filter === "missing"}
          class:on={filter === "missing"}
          onclick={() => (filter = "missing")}
        >
          Sans image <span class="count">{missingCount}</span>
        </button>
      {/if}
      {#each kindsPresent as k (k.kind)}
        <button
          role="tab"
          aria-selected={filter === k.kind}
          class:on={filter === k.kind}
          style="--tint: {KIND_LOOK[k.kind].tint}"
          onclick={() => (filter = k.kind)}
        >
          <Icon name={KIND_LOOK[k.kind].icon} size={14} />
          {k.plural}
        </button>
      {/each}
    </div>
  </div>

  {#if error}<p class="error" role="alert" transition:fade>{error}</p>{/if}

  <div class="grid">
    {#if filter === "all"}
      <button type="button" class="tile map-tile" onclick={onmap}>
        <div class="art">
          {#if map}
            <img src={map.image_url} alt="" loading="lazy" />
          {:else}
            <span class="empty-art"><Icon name="map" size={26} /></span>
          {/if}
        </div>
        <div class="meta">
          <span class="name">Carte du monde</span>
          <span class="kind">{map ? "Ouvrir l'éditeur" : "Importer ou générer"}</span>
        </div>
      </button>
    {/if}

    {#each shown as entry (entry.id)}
      {@const look = KIND_LOOK[entry.kind]}
      {@const proposal = proposals[entry.id]}
      {@const state = busy[entry.id]}
      <article
        class="tile"
        class:drop={dropOn === entry.id}
        style="--tint: {look.tint}"
        ondragover={(e) => {
          if (!e.dataTransfer?.types.includes("Files")) return;
          e.preventDefault();
          dropOn = entry.id;
        }}
        ondragleave={() => dropOn === entry.id && (dropOn = null)}
        ondrop={(e) => {
          e.preventDefault();
          dropOn = null;
          void upload(entry, e.dataTransfer?.files?.[0]);
        }}
      >
        <div class="art" class:portrait={isPortrait(entry.kind)}>
          {#if proposal}
            <img src={proposal.url} alt="Proposition pour {entry.name}" />
            <span class="badge">Proposition</span>
          {:else if entry.image_url}
            <img src={entry.image_url} alt={entry.name} loading="lazy" />
          {:else}
            <span class="empty-art"><Icon name={look.icon} size={26} /><small>Déposez une image</small></span>
          {/if}
          {#if state === "generate" || state === "upload" || state === "keep"}
            <div class="working" transition:fade={{ duration: 120 }}>
              <span class="pulse" aria-hidden="true"></span>
              <small>{state === "generate" ? "Génération…" : "Envoi…"}</small>
            </div>
          {/if}
        </div>
        <div class="meta">
          <button type="button" class="name" onclick={() => onselect(entry.id)}>{entry.name}</button>
          <span class="kind">{kindLabel(entry.kind)}</span>
        </div>
        <div class="actions">
          {#if proposal}
            <Button size="sm" onclick={() => keep(entry)} disabled={!!state}><Icon name="check" size={14} /> Garder</Button>
            <button type="button" class="icon-btn" title="Autre proposition" aria-label="Autre proposition" disabled={!!state} onclick={() => generate(entry)}>
              <Icon name="dice" size={15} />
            </button>
            <button type="button" class="icon-btn" title="Écarter" aria-label="Écarter la proposition" disabled={!!state} onclick={() => dropProposal(entry.id)}>
              <Icon name="close" size={15} />
            </button>
          {:else}
            <button type="button" class="act" disabled={!!state} onclick={() => generate(entry)}>
              <Icon name="sparkle" size={14} /> Générer
            </button>
            <button type="button" class="act" disabled={!!state} onclick={() => pick(entry)}>
              <Icon name="upload" size={14} /> Importer
            </button>
            {#if entry.image_url}
              <button type="button" class="icon-btn" title="Retirer l'image" aria-label="Retirer l'image de {entry.name}" disabled={!!state} onclick={() => remove(entry)}>
                <Icon name="trash" size={14} />
              </button>
            {/if}
          {/if}
        </div>
      </article>
    {/each}
  </div>

  {#if !canon.length}
    <p class="note">Validez des fiches dans le volet Fiches : leurs images apparaîtront ici.</p>
  {:else}
    <p class="note">
      Une image générée n'est enregistrée que si vous la gardez. Chaque génération utilise l'IA d'images (30 par jour).
    </p>
  {/if}
</div>

<style>
  .gallery {
    display: grid;
    gap: var(--lf-space-4);
  }
  .style-card {
    display: grid;
    gap: var(--lf-space-2);
    padding: var(--lf-space-4);
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
  }
  .style-head h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .style-head p {
    margin: 4px 0 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .style-row {
    display: flex;
    gap: var(--lf-space-2);
  }
  .style-row input {
    flex: 1;
    min-width: 0;
    padding: 8px 12px;
    border-radius: var(--lf-radius-md, 10px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
  }
  .ideas {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .ideas button {
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px dashed var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .ideas button:hover {
    color: var(--lf-text);
    border-style: solid;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .filters button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 12px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .filters button.on {
    color: var(--lf-text);
    border-color: var(--tint, var(--lf-accent));
    background: color-mix(in srgb, var(--tint, var(--lf-accent)) 12%, transparent);
  }
  .count {
    font-size: var(--lf-text-xs);
    opacity: 0.7;
  }
  .error {
    margin: 0;
    color: var(--lf-danger, #b3261e);
    font-size: var(--lf-text-sm);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: var(--lf-space-3);
    align-items: start;
  }
  .tile {
    display: grid;
    gap: 8px;
    padding: 8px;
    border-radius: var(--lf-radius-lg, 14px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    text-align: left;
    color: var(--lf-text);
    font: inherit;
    transition:
      border-color 0.15s,
      transform 0.15s;
  }
  .tile.drop {
    border-color: var(--tint, var(--lf-accent));
    transform: scale(1.02);
  }
  .map-tile {
    cursor: pointer;
  }
  .map-tile:hover {
    border-color: var(--lf-accent);
  }
  .art {
    position: relative;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: var(--lf-radius-md, 10px);
    background: color-mix(in srgb, var(--tint, var(--lf-text-dim)) 10%, var(--lf-bg));
  }
  .art.portrait img {
    object-position: center 22%;
  }
  .art img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .empty-art {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 6px;
    color: color-mix(in srgb, var(--tint, var(--lf-text-dim)) 70%, var(--lf-text-dim));
    border: 1.5px dashed color-mix(in srgb, var(--tint, var(--lf-text-dim)) 40%, transparent);
    border-radius: inherit;
  }
  .empty-art small {
    font-size: var(--lf-text-xs);
  }
  .badge {
    position: absolute;
    top: 8px;
    left: 8px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: var(--lf-text-xs);
    font-weight: 600;
    color: var(--lf-bg);
    background: var(--tint, var(--lf-accent));
  }
  .working {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 8px;
    background: color-mix(in srgb, var(--lf-bg) 70%, transparent);
    backdrop-filter: blur(2px);
  }
  .pulse {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--tint, var(--lf-accent));
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      transform: scale(1.6);
      opacity: 0.4;
    }
  }
  .meta {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .name {
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  button.name:hover {
    text-decoration: underline;
  }
  .kind {
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .act {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border-radius: 8px;
    border: 1px solid var(--lf-border);
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .act:hover:not(:disabled) {
    border-color: var(--tint, var(--lf-accent));
  }
  .icon-btn {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    margin-left: auto;
    border-radius: 8px;
    border: 1px solid transparent;
    background: none;
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .icon-btn + .icon-btn {
    margin-left: 0;
  }
  .icon-btn:hover:not(:disabled) {
    color: var(--lf-text);
    border-color: var(--lf-border);
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .note {
    margin: 0;
    text-align: center;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
</style>
