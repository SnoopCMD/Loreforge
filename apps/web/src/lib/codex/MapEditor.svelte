<script lang="ts">
  import { fade } from "svelte/transition";
  import {
    ApiError,
    removeMap,
    updateEntry,
    uploadMap,
    type CodexEntry,
    type CodexLink,
    type MapPos,
    type WorldMap,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { KIND_LOOK } from "./kinds";
  import MapGenerator from "./MapGenerator.svelte";

  // Atelier, volet Carte (R5) : l'auteur importe l'image de son monde et y
  // pose ses lieux. Les positions sont en fraction de l'image : elles tiennent
  // quelle que soit la taille d'affichage, et survivent à un changement
  // d'image du même territoire.
  let {
    bibleId,
    map,
    entries,
    links,
    onmap,
    onsaved,
    onselect,
  }: {
    bibleId: string;
    map: WorldMap | null;
    entries: CodexEntry[];
    links: CodexLink[];
    onmap: (map: WorldMap | null) => void;
    onsaved: (entry: CodexEntry) => void;
    onselect: (id: string) => void;
  } = $props();

  const tint = KIND_LOOK.location.tint;
  const locations = $derived(
    entries.filter((e) => e.kind === "location").sort((a, b) => a.name.localeCompare(b.name, "fr")),
  );
  const placed = $derived(locations.filter((e) => e.map_pos));
  const unplaced = $derived(locations.filter((e) => !e.map_pos));

  // Routes entre lieux placés : les liens du codex, dessinés en pointillés.
  const routes = $derived.by(() => {
    const at = new Map(placed.map((e) => [e.id, posOf(e)]));
    return links
      .filter((l) => at.has(l.from_id) && at.has(l.to_id))
      .map((l) => ({ id: l.id, a: at.get(l.from_id)!, b: at.get(l.to_id)!, relation: l.relation }));
  });

  let error = $state<string | null>(null);
  let busy = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);
  let stage = $state<HTMLDivElement | null>(null);
  let confirmRemove = $state(false);
  let generating = $state(false);
  const canGenerate = $derived(locations.some((l) => l.status === "canon"));

  // ── Image ──
  async function onFile(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    busy = true;
    error = null;
    try {
      onmap(await uploadMap(bibleId, file));
    } catch (err) {
      error =
        err instanceof ApiError && err.status === 413
          ? "Carte trop lourde (10 Mo maximum)."
          : err instanceof ApiError
            ? err.message
            : "L'image n'a pas pu être envoyée.";
    } finally {
      busy = false;
      if (fileInput) fileInput.value = "";
    }
  }
  async function dropMap() {
    busy = true;
    try {
      await removeMap(bibleId);
      onmap(null);
      confirmRemove = false;
    } catch {
      error = "La carte n'a pas pu être retirée.";
    } finally {
      busy = false;
    }
  }

  // ── Épingles ──
  // Position affichée : celle d'un glisser en cours, sinon celle enregistrée.
  let dragging = $state<{ id: string; pos: MapPos; moved: boolean } | null>(null);
  function posOf(e: CodexEntry): MapPos {
    return dragging?.id === e.id ? dragging.pos : (e.map_pos ?? { x: 0.5, y: 0.5 });
  }

  function toPos(clientX: number, clientY: number): MapPos | null {
    const r = stage?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return null;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((clientX - r.left) / r.width), y: clamp((clientY - r.top) / r.height) };
  }

  async function save(entry: CodexEntry, pos: MapPos | null) {
    error = null;
    // Optimiste : l'épingle reste où on l'a lâchée pendant l'enregistrement.
    onsaved({ ...entry, map_pos: pos });
    try {
      onsaved(await updateEntry(bibleId, entry.id, { map_pos: pos }));
    } catch {
      onsaved(entry);
      error = `« ${entry.name} » n'a pas pu être placé.`;
    }
  }

  function pinDown(e: PointerEvent, entry: CodexEntry) {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging = { id: entry.id, pos: posOf(entry), moved: false };
  }
  function pinMove(e: PointerEvent) {
    if (!dragging) return;
    const pos = toPos(e.clientX, e.clientY);
    if (pos) dragging = { ...dragging, pos, moved: true };
  }
  function pinUp(entry: CodexEntry) {
    const d = dragging;
    dragging = null;
    if (!d || d.id !== entry.id) return;
    if (d.moved) void save(entry, d.pos);
    else onselect(entry.id);
  }
  function pinKey(e: KeyboardEvent, entry: CodexEntry) {
    // Au clavier : les flèches déplacent l'épingle, Entrée ouvre la fiche.
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d || !entry.map_pos) return;
    e.preventDefault();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    void save(entry, { x: clamp(entry.map_pos.x + d[0]), y: clamp(entry.map_pos.y + d[1]) });
  }

  // Poser un lieu : glisser depuis la liste, ou « Placer » puis un clic.
  let armed = $state<string | null>(null);
  let dropping = $state(false);
  function stageClick(e: MouseEvent) {
    if (!armed) return;
    const entry = locations.find((l) => l.id === armed);
    const pos = toPos(e.clientX, e.clientY);
    armed = null;
    if (entry && pos) void save(entry, pos);
  }
  function stageDrop(e: DragEvent) {
    e.preventDefault();
    dropping = false;
    const entry = locations.find((l) => l.id === e.dataTransfer?.getData("text/x-loreforge-place"));
    const pos = toPos(e.clientX, e.clientY);
    if (entry && pos) void save(entry, pos);
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape" && armed) armed = null;
  }
</script>

<svelte:window onkeydown={onkey} />

<section class="map-editor" style="--tint: {tint}">
  <input
    bind:this={fileInput}
    class="visually-hidden"
    type="file"
    accept="image/png,image/jpeg,image/gif,image/webp"
    onchange={(e) => onFile((e.currentTarget as HTMLInputElement).files)}
  />

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if !map}
    <div class="empty" in:fade>
      <span class="glyph" aria-hidden="true"><Icon name="map" size={30} /></span>
      <h2>Donnez une carte à votre monde.</h2>
      <p>
        Générez-la d'après les lieux de votre codex, ou importez votre propre image (PNG, JPEG ou WebP, 10 Mo
        maximum). En jeu, le joueur la découvrira peu à peu, à mesure qu'il visite les lieux.
      </p>
      <div class="empty-actions">
        <Button size="lg" onclick={() => (generating = true)} disabled={busy || !canGenerate}>
          <Icon name="wand" size={18} /> Générer depuis le codex
        </Button>
        <Button loading={!!busy} size="lg" variant="secondary" onclick={() => fileInput?.click()} disabled={busy}>
          <Icon name="upload" size={18} /> {busy ? "Envoi…" : "Importer une image"}
        </Button>
      </div>
      {#if locations.length === 0}
        <p class="hint">Ce codex n'a pas encore de lieux : créez-en depuis le volet Fiches.</p>
      {/if}
    </div>
  {:else}
    <div class="layout">
      <div class="board">
        <div class="tools">
          <p class="hint">
            {#if armed}
              Cliquez sur la carte pour y poser « {locations.find((l) => l.id === armed)?.name} ». Échap pour annuler.
            {:else}
              Glissez un lieu de la liste sur la carte. Glissez une épingle pour la déplacer, cliquez-la pour ouvrir sa fiche.
            {/if}
          </p>
          <div class="tool-actions">
            {#if confirmRemove}
              <span class="confirm">Retirer l'image ? Les épingles restent.</span>
              <Button size="sm" variant="ghost" onclick={() => (confirmRemove = false)}>Non</Button>
              <Button size="sm" variant="danger" onclick={dropMap} disabled={busy}>Retirer</Button>
            {:else}
              <Button size="sm" variant="ghost" onclick={() => (generating = true)} disabled={busy || !canGenerate}>
                <Icon name="wand" size={15} /> Générer
              </Button>
              <Button loading={!!busy} size="sm" variant="ghost" onclick={() => fileInput?.click()} disabled={busy}>
                <Icon name="image" size={15} /> {busy ? "Envoi…" : "Changer l'image"}
              </Button>
              <Button size="sm" variant="ghost" onclick={() => (confirmRemove = true)} disabled={busy}>
                <Icon name="trash" size={15} /> Retirer
              </Button>
            {/if}
          </div>
        </div>

        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div
          class="stage"
          class:armed
          class:dropping
          bind:this={stage}
          onclick={stageClick}
          ondragover={(e) => {
            e.preventDefault();
            dropping = true;
          }}
          ondragleave={() => (dropping = false)}
          ondrop={stageDrop}
        >
          <img src={map.image_url} alt="Carte de l'univers" draggable="false" />
          <svg class="routes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {#each routes as r (r.id)}
              <line x1={r.a.x * 100} y1={r.a.y * 100} x2={r.b.x * 100} y2={r.b.y * 100} />
            {/each}
          </svg>
          {#each placed as entry (entry.id)}
            {@const p = posOf(entry)}
            <button
              type="button"
              class="pin"
              class:lifted={dragging?.id === entry.id}
              style="left: {p.x * 100}%; top: {p.y * 100}%"
              aria-label="{entry.name} — flèches pour déplacer, Entrée pour ouvrir"
              onpointerdown={(e) => pinDown(e, entry)}
              onpointermove={pinMove}
              onpointerup={() => pinUp(entry)}
              onpointercancel={() => (dragging = null)}
              onkeydown={(e) => {
                if (e.key === "Enter") onselect(entry.id);
                else pinKey(e, entry);
              }}
              onclick={(e) => e.stopPropagation()}
            >
              <span class="dot" aria-hidden="true">
                {#if entry.image_url}<img src={entry.image_url} alt="" />{:else}<Icon name="pin" size={14} />{/if}
              </span>
              <span class="label">{entry.name}</span>
            </button>
          {/each}
        </div>
      </div>

      <aside class="side">
        <h3>À placer <span class="count">{unplaced.length}</span></h3>
        {#if unplaced.length === 0}
          <p class="side-empty">{locations.length ? "Tous les lieux sont sur la carte." : "Aucun lieu au codex pour l'instant."}</p>
        {/if}
        <ul>
          {#each unplaced as entry (entry.id)}
            <li
              class="item"
              class:on={armed === entry.id}
              draggable="true"
              ondragstart={(e) => {
                e.dataTransfer?.setData("text/x-loreforge-place", entry.id);
                if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
              }}
            >
              <span class="grip" aria-hidden="true"><Icon name="pin" size={14} /></span>
              <span class="name">{entry.name}</span>
              <button type="button" class="mini" onclick={() => (armed = armed === entry.id ? null : entry.id)}>
                {armed === entry.id ? "Annuler" : "Placer"}
              </button>
            </li>
          {/each}
        </ul>

        {#if placed.length}
          <h3>Sur la carte <span class="count">{placed.length}</span></h3>
          <ul>
            {#each placed as entry (entry.id)}
              <li class="item">
                <button type="button" class="name link" onclick={() => onselect(entry.id)}>{entry.name}</button>
                <button type="button" class="mini" onclick={() => save(entry, null)} aria-label="Retirer {entry.name} de la carte">
                  Retirer
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </aside>
    </div>
  {/if}
</section>

{#if generating}
  <MapGenerator
    {bibleId}
    {entries}
    replacing={Boolean(map)}
    onclose={() => (generating = false)}
    ondone={(m, located) => {
      onmap(m);
      for (const e of located) onsaved(e);
      generating = false;
    }}
  />
{/if}

<style>
  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--lf-space-2);
  }
  .map-editor {
    margin-top: var(--lf-space-4);
  }
  .error {
    color: var(--lf-danger, #e5484d);
    margin: 0 0 var(--lf-space-3);
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: var(--lf-space-3);
    text-align: center;
    padding: var(--lf-space-8, 48px) var(--lf-space-4);
    border: 1px dashed var(--lf-border);
    border-radius: var(--lf-radius-lg, 16px);
  }
  .empty h2 {
    margin: 0;
    font-family: var(--lf-font-display);
  }
  .empty p {
    margin: 0;
    max-width: 52ch;
    color: var(--lf-text-dim);
  }
  .glyph {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    border-radius: 50%;
    color: var(--tint);
    background: color-mix(in srgb, var(--tint) 14%, transparent);
  }
  .hint {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: var(--lf-space-4);
    align-items: start;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--lf-space-2);
    margin-bottom: var(--lf-space-2);
  }
  .tool-actions {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
  }
  .confirm {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }

  .stage {
    position: relative;
    border-radius: var(--lf-radius-lg, 16px);
    overflow: hidden;
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    user-select: none;
    touch-action: none;
  }
  .stage.armed {
    cursor: crosshair;
  }
  .stage.dropping {
    outline: 2px dashed var(--tint);
    outline-offset: -4px;
  }
  .stage > img {
    display: block;
    width: 100%;
    height: auto;
  }
  .routes {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .routes line {
    stroke: var(--tint);
    stroke-width: 2;
    stroke-dasharray: 6 5;
    vector-effect: non-scaling-stroke;
    opacity: 0.8;
  }

  .pin {
    position: absolute;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: none;
    cursor: grab;
    touch-action: none;
    color: var(--lf-text);
  }
  .pin.lifted {
    cursor: grabbing;
    z-index: 2;
  }
  .dot {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    overflow: hidden;
    color: var(--lf-bg);
    background: var(--tint);
    border: 2px solid var(--lf-bg);
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.45);
    transition: transform 0.15s;
  }
  .dot img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .pin:hover .dot,
  .pin:focus-visible .dot,
  .pin.lifted .dot {
    transform: scale(1.15);
  }
  .pin:focus-visible {
    outline: none;
  }
  .pin:focus-visible .dot {
    outline: 2px solid var(--lf-accent, var(--tint));
    outline-offset: 2px;
  }
  .label {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: var(--lf-text-xs);
    font-weight: 600;
    white-space: nowrap;
    background: color-mix(in srgb, var(--lf-bg) 82%, transparent);
    backdrop-filter: blur(4px);
  }

  .side {
    display: grid;
    gap: var(--lf-space-2);
    padding: var(--lf-space-3);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg, 16px);
    background: var(--lf-surface);
  }
  .side h3 {
    margin: var(--lf-space-2) 0 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .side h3:first-child {
    margin-top: 0;
  }
  .count {
    margin-left: 4px;
    color: var(--tint);
  }
  .side ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 4px;
  }
  .side-empty {
    margin: 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    padding: 6px 8px;
    border-radius: var(--lf-radius-md, 10px);
    border: 1px solid transparent;
  }
  .item[draggable="true"] {
    cursor: grab;
  }
  .item:hover,
  .item.on {
    border-color: var(--lf-border);
    background: color-mix(in srgb, var(--tint) 8%, transparent);
  }
  .grip {
    color: var(--tint);
    display: grid;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--lf-text-sm);
  }
  .link {
    text-align: left;
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text);
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  .mini {
    flex: none;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .mini:hover {
    color: var(--lf-text);
    border-color: var(--tint);
  }

  @media (max-width: 860px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
</style>
