<script lang="ts">
  import { onDestroy } from "svelte";
  import { fade, scale } from "svelte/transition";
  import {
    ApiError,
    layoutMap,
    paintMap,
    setPins,
    uploadMap,
    type CodexEntry,
    type MapLayout,
    type WorldMap,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { generateMap, mapToFile, type Terrain, type WorldShape } from "./mapgen";

  // Générateur de carte (R5) : le cartographe (un appel court) place les lieux
  // d'après le codex, puis le navigateur dessine un terrain qui colle à cette
  // disposition. L'auteur regarde, retire au sort, et garde s'il veut.
  let {
    bibleId,
    entries,
    replacing,
    onclose,
    ondone,
  }: {
    bibleId: string;
    entries: CodexEntry[];
    replacing: boolean;
    onclose: () => void;
    ondone: (map: WorldMap, locations: CodexEntry[]) => void;
  } = $props();

  const SHAPES: Array<{ value: WorldShape; label: string }> = [
    { value: "continent", label: "Continent" },
    { value: "archipelago", label: "Archipel" },
    { value: "peninsula", label: "Péninsule" },
    { value: "inland", label: "Terres" },
  ];

  let phase = $state<"reading" | "drawing" | "ready" | "painting" | "saving">("reading");
  let error = $state<string | null>(null);
  let layout = $state<MapLayout | null>(null);
  let shape = $state<WorldShape>("continent");
  let seed = $state(Math.floor(Math.random() * 2 ** 31));
  let preview = $state<string | null>(null);
  let canvas: HTMLCanvasElement | null = null;

  // ── Rendu peint : le dessin, repeint par un modèle d'image ──
  // Il garde la géographie, donc les épingles. Toute retouche (lieu déplacé,
  // forme, tirage) l'efface : il faut repeindre le nouveau dessin.
  let painted = $state<{ url: string; blob: Blob } | null>(null);
  let showPainted = $state(false);
  const shownImage = $derived(showPainted && painted ? painted.url : preview);

  function dropPainting() {
    if (painted) URL.revokeObjectURL(painted.url);
    painted = null;
    showPainted = false;
  }

  async function paint() {
    if (!canvas || phase !== "ready") return;
    editing = null;
    phase = "painting";
    error = null;
    try {
      // Le modèle veut une image d'entrée sous 512 px : on envoie une miniature.
      const k = Math.min(1, 504 / Math.max(canvas.width, canvas.height));
      const thumb = document.createElement("canvas");
      thumb.width = Math.round(canvas.width * k);
      thumb.height = Math.round(canvas.height * k);
      const g = thumb.getContext("2d")!;
      g.imageSmoothingQuality = "high";
      g.drawImage(canvas, 0, 0, thumb.width, thumb.height);
      const draft = await new Promise<Blob | null>((r) => thumb.toBlob(r, "image/jpeg", 0.9));
      if (!draft) throw new Error("export impossible");
      const blob = await paintMap(bibleId, draft, canvas.width, canvas.height);
      dropPainting();
      painted = { url: URL.createObjectURL(blob), blob };
      showPainted = true;
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Le peintre n'a pas pu repeindre la carte.";
    } finally {
      phase = "ready";
    }
  }

  const TERRAIN_LABEL: Record<Terrain, string> = {
    plain: "Plaine",
    forest: "Forêt",
    hills: "Collines",
    mountain: "Montagne",
    swamp: "Marais",
    desert: "Désert",
    snow: "Neiges",
    coast: "Côte",
    island: "Île",
    lake: "Bord de lac",
  };

  const names = $derived(new Map(entries.map((e) => [e.id, e.name])));

  // ── Retouche à la main : glisser un lieu, changer son terrain ──
  // Le terrain se redessine avec la MÊME graine : seul le voisinage du lieu
  // déplacé change, le reste de la carte ne bouge pas.
  let stageEl = $state<HTMLDivElement | null>(null);
  let dragging = $state<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  let editing = $state<string | null>(null);
  const editingPlace = $derived(layout?.places.find((p) => p.id === editing) ?? null);

  function grab(e: PointerEvent, id: string) {
    if (phase !== "ready" || e.button !== 0) return;
    const p = layout?.places.find((q) => q.id === id);
    if (!p) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging = { id, x: p.x, y: p.y, moved: false };
  }
  function drag(e: PointerEvent) {
    const r = stageEl?.getBoundingClientRect();
    if (!dragging || !r?.width) return;
    const x = Math.min(0.96, Math.max(0.04, (e.clientX - r.left) / r.width));
    const y = Math.min(0.96, Math.max(0.04, (e.clientY - r.top) / r.height));
    const moved = dragging.moved || Math.hypot((x - dragging.x) * r.width, (y - dragging.y) * r.height) > 4;
    dragging = { ...dragging, x, y, moved };
  }
  function drop() {
    const d = dragging;
    dragging = null;
    if (!d || !layout) return;
    if (!d.moved) {
      editing = editing === d.id ? null : d.id;
      return;
    }
    editing = null;
    layout = { ...layout, places: layout.places.map((p) => (p.id === d.id ? { ...p, x: d.x, y: d.y } : p)) };
    void draw();
  }
  function setTerrain(id: string, terrain: Terrain) {
    if (!layout) return;
    layout = { ...layout, places: layout.places.map((p) => (p.id === id ? { ...p, terrain } : p)) };
    void draw();
  }
  const shown = (p: { id: string; x: number; y: number }) => (dragging?.id === p.id ? dragging : p);
  const locationCount = $derived(entries.filter((e) => e.kind === "location" && e.status === "canon").length);
  const missing = $derived(layout ? Math.max(0, locationCount - layout.places.length) : 0);

  async function read() {
    phase = "reading";
    error = null;
    try {
      layout = await layoutMap(bibleId);
      shape = layout.shape;
      await draw();
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Le cartographe n'a pas pu lire vos lieux.";
      phase = layout ? "ready" : "reading";
    }
  }

  async function draw() {
    if (!layout) return;
    phase = "drawing";
    dropPainting();
    // Laisse le navigateur afficher « Le cartographe dessine… » avant le calcul.
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
    canvas = generateMap({ ...layout, shape }, { seed });
    preview = canvas.toDataURL("image/jpeg", 0.85);
    phase = "ready";
  }

  function reroll() {
    seed = Math.floor(Math.random() * 2 ** 31);
    void draw();
  }

  async function keep() {
    if (!canvas || !layout) return;
    phase = "saving";
    error = null;
    try {
      const file =
        showPainted && painted
          ? new File([painted.blob], `carte-peinte.${painted.blob.type === "image/png" ? "png" : "jpg"}`, {
              type: painted.blob.type || "image/jpeg",
            })
          : await mapToFile(canvas);
      const map = await uploadMap(bibleId, file);
      const locations = await setPins(
        bibleId,
        layout.places.map((p) => ({ id: p.id, x: p.x, y: p.y })),
      );
      ondone(map, locations);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La carte n'a pas pu être enregistrée.";
      phase = "ready";
    }
  }

  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape" && phase !== "saving") onclose();
  }

  onDestroy(dropPainting);

  void read();
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" transition:fade={{ duration: 160 }} aria-hidden="true"></div>
<div class="panel" role="dialog" aria-modal="true" aria-label="Générer une carte" transition:scale={{ start: 0.97, duration: 200 }}>
  <header class="head">
    <div>
      <h2>Générer une carte</h2>
      <p>D'après les lieux de votre codex : leurs descriptions décident du relief, des côtes et de leur place.</p>
    </div>
    <button class="close" onclick={onclose} disabled={phase === "saving"} aria-label="Fermer"><Icon name="close" /></button>
  </header>

  <div class="view">
    {#if preview && layout}
      <div class="canvas" class:dim={phase === "drawing" || phase === "painting"} bind:this={stageEl}>
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <img src={shownImage} alt="Aperçu de la carte générée" draggable="false" onclick={() => (editing = null)} />
        {#each layout.places as p (p.id)}
          {@const at = shown(p)}
          <button
            type="button"
            class="pin"
            class:on={editing === p.id}
            class:lifted={dragging?.id === p.id}
            style="left: {at.x * 100}%; top: {at.y * 100}%"
            aria-label="{names.get(p.id) ?? 'Lieu'} — glisser pour déplacer, cliquer pour changer le terrain"
            onpointerdown={(e) => grab(e, p.id)}
            onpointermove={drag}
            onpointerup={drop}
            onpointercancel={() => (dragging = null)}
          >
            <span class="dot" aria-hidden="true"></span>
            <span class="label">{names.get(p.id) ?? "?"}</span>
          </button>
        {/each}
        {#if editingPlace && phase === "ready"}
          <div
            class="terrain"
            style="left: {editingPlace.x * 100}%; top: {editingPlace.y * 100}%"
            class:above={editingPlace.y > 0.6}
            transition:fade={{ duration: 120 }}
          >
            <p class="terrain-name">{names.get(editingPlace.id)}</p>
            <div class="terrain-grid">
              {#each Object.entries(TERRAIN_LABEL) as [t, label] (t)}
                <button
                  type="button"
                  class:on={editingPlace.terrain === t}
                  onclick={() => setTerrain(editingPlace.id, t as Terrain)}>{label}</button
                >
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {/if}
    {#if phase === "reading" || phase === "drawing" || phase === "painting"}
      <div class="working" in:fade>
        <span class="pulse" aria-hidden="true"></span>
        <p>
          {phase === "reading"
            ? "Le cartographe lit vos lieux…"
            : phase === "drawing"
              ? "Le cartographe dessine…"
              : "Le peintre reprend la carte… (une quinzaine de secondes)"}
        </p>
      </div>
    {/if}
    {#if error && !preview}<p class="error center" role="alert">{error}</p>{/if}
  </div>

  <footer class="foot">
    {#if error && preview}<p class="error" role="alert">{error}</p>{/if}
    {#if missing}
      <p class="note">{missing} lieu{missing > 1 ? "x" : ""} n'a pas trouvé place : vous pourrez le{missing > 1 ? "s" : ""} poser à la main.</p>
    {/if}
    {#if phase === "ready" && !painted}
      <p class="note">
        Glissez un lieu pour le déplacer (le relief suit), cliquez-le pour changer son terrain. Une fois le dessin
        à votre goût, « Peindre » en fait une carte illustrée.
      </p>
    {:else if phase === "ready" && painted}
      <p class="note">
        La peinture garde la géographie du dessin ; vérifiez que les lieux tombent juste. Toute retouche la remplace
        par un nouveau dessin.
      </p>
    {/if}
    {#if replacing && phase === "ready"}
      <p class="note">Garder cette carte remplace l'image actuelle et déplace les épingles des lieux placés ici.</p>
    {/if}
    <div class="row">
      <div class="shapes" role="radiogroup" aria-label="Forme du monde">
        {#each SHAPES as s (s.value)}
          <button
            type="button"
            role="radio"
            aria-checked={shape === s.value}
            class:on={shape === s.value}
            disabled={!layout || phase !== "ready"}
            onclick={() => {
              shape = s.value;
              void draw();
            }}>{s.label}</button
          >
        {/each}
      </div>
      {#if painted}
        <div class="shapes" role="radiogroup" aria-label="Rendu">
          <button type="button" role="radio" aria-checked={!showPainted} class:on={!showPainted} onclick={() => (showPainted = false)}>Dessin</button>
          <button type="button" role="radio" aria-checked={showPainted} class:on={showPainted} onclick={() => (showPainted = true)}>Peinture</button>
        </div>
      {/if}
      <span class="spacer"></span>
      <Button variant="ghost" size="sm" onclick={read} disabled={phase !== "ready" && !error}>
        <Icon name="wand" size={15} /> Relire le codex
      </Button>
      <Button variant="secondary" size="sm" onclick={reroll} disabled={!layout || phase !== "ready"}>
        <Icon name="dice" size={15} /> Autre tirage
      </Button>
      <Button variant="secondary" size="sm" onclick={paint} disabled={!layout || phase !== "ready"}>
        <Icon name="sparkle" size={15} /> {painted ? "Repeindre" : "Peindre"}
      </Button>
      <Button loading={phase === "saving"} size="md" onclick={keep} disabled={!layout || phase !== "ready"}>
        <Icon name="check" size={16} /> {phase === "saving" ? "Enregistrement…" : "Utiliser cette carte"}
      </Button>
    </div>
  </footer>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgb(12 10 8 / 0.6);
  }
  .panel {
    position: fixed;
    z-index: 41;
    inset: 4vh 4vw;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: var(--lf-space-3);
    padding: var(--lf-space-4);
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    box-shadow: 0 20px 60px rgb(0 0 0 / 0.5);
  }
  .head {
    display: flex;
    justify-content: space-between;
    gap: var(--lf-space-3);
  }
  .head h2 {
    margin: 0;
    font-family: var(--lf-font-display);
  }
  .head p {
    margin: 4px 0 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .close {
    flex: none;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 50%;
    background: var(--lf-surface);
    color: var(--lf-text);
    cursor: pointer;
  }
  .view {
    position: relative;
    display: grid;
    place-items: center;
    min-height: 0;
    overflow: hidden;
    border-radius: var(--lf-radius-md, 12px);
    background: var(--lf-surface);
  }
  .canvas {
    position: relative;
    width: fit-content;
    max-width: 100%;
    transition: opacity 0.2s;
  }
  .canvas.dim {
    opacity: 0.35;
  }
  .canvas img {
    display: block;
    max-width: 100%;
    max-height: calc(92vh - 220px);
    width: auto;
    height: auto;
  }
  .pin {
    position: absolute;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 0;
    border: 0;
    background: none;
    cursor: grab;
    touch-action: none;
  }
  .pin.lifted {
    cursor: grabbing;
    z-index: 2;
  }
  .pin.on .dot,
  .pin.lifted .dot {
    transform: scale(1.3);
  }
  .canvas img {
    user-select: none;
  }
  .terrain {
    position: absolute;
    z-index: 3;
    transform: translate(-50%, 22px);
    width: 250px;
    padding: var(--lf-space-2);
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.4);
  }
  .terrain.above {
    transform: translate(-50%, calc(-100% - 22px));
  }
  .terrain-name {
    margin: 0 0 6px;
    font-weight: 600;
    font-size: var(--lf-text-sm);
  }
  .terrain-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 4px;
  }
  .terrain-grid button {
    padding: 4px 8px;
    border-radius: 8px;
    border: 1px solid var(--lf-border);
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-xs);
    text-align: left;
    cursor: pointer;
  }
  .terrain-grid button.on {
    border-color: var(--lf-accent, #b5452d);
    background: color-mix(in srgb, var(--lf-accent, #b5452d) 14%, transparent);
  }
  .dot {
    transition: transform 0.15s;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--lf-accent, #b5452d);
    border: 2px solid #f4ecd8;
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.5);
  }
  .label {
    padding: 1px 7px;
    border-radius: 999px;
    font-size: var(--lf-text-xs);
    font-weight: 600;
    white-space: nowrap;
    color: #2a2118;
    background: rgb(244 236 216 / 0.85);
  }
  .working {
    position: absolute;
    display: grid;
    justify-items: center;
    gap: var(--lf-space-2);
    color: var(--lf-text-dim);
  }
  .working p {
    margin: 0;
  }
  .pulse {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--lf-accent, #b5452d);
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      transform: scale(1.6);
      opacity: 0.4;
    }
  }
  .foot {
    display: grid;
    gap: var(--lf-space-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-2);
  }
  .spacer {
    flex: 1;
  }
  .shapes {
    display: inline-flex;
    gap: 2px;
    padding: 3px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
  }
  .shapes button {
    padding: 4px 12px;
    border: 0;
    border-radius: 999px;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .shapes button.on {
    color: var(--lf-text);
    background: var(--lf-surface);
  }
  .shapes button:disabled {
    cursor: default;
  }
  .note,
  .error {
    margin: 0;
    font-size: var(--lf-text-sm);
  }
  .note {
    color: var(--lf-text-dim);
  }
  .error {
    color: var(--lf-danger, #c2412d);
  }
  .center {
    text-align: center;
    padding: var(--lf-space-4);
  }
  @media (max-width: 700px) {
    .panel {
      inset: 0;
      padding-top: max(var(--lf-space-4), env(safe-area-inset-top));
      padding-bottom: max(var(--lf-space-4), env(safe-area-inset-bottom));
      border-radius: 0;
    }
  }
</style>
