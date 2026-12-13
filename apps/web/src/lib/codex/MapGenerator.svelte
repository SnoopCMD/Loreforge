<script lang="ts">
  import { fade, scale } from "svelte/transition";
  import {
    ApiError,
    layoutMap,
    setPins,
    uploadMap,
    type CodexEntry,
    type MapLayout,
    type WorldMap,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { generateMap, mapToFile, type WorldShape } from "./mapgen";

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

  let phase = $state<"reading" | "drawing" | "ready" | "saving">("reading");
  let error = $state<string | null>(null);
  let layout = $state<MapLayout | null>(null);
  let shape = $state<WorldShape>("continent");
  let seed = $state(Math.floor(Math.random() * 2 ** 31));
  let preview = $state<string | null>(null);
  let canvas: HTMLCanvasElement | null = null;

  const names = $derived(new Map(entries.map((e) => [e.id, e.name])));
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
      const map = await uploadMap(bibleId, await mapToFile(canvas));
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
      <div class="canvas" class:dim={phase === "drawing"}>
        <img src={preview} alt="Aperçu de la carte générée" />
        {#each layout.places as p (p.id)}
          <span class="pin" style="left: {p.x * 100}%; top: {p.y * 100}%">
            <span class="dot" aria-hidden="true"></span>
            <span class="label">{names.get(p.id) ?? "?"}</span>
          </span>
        {/each}
      </div>
    {/if}
    {#if phase === "reading" || phase === "drawing"}
      <div class="working" in:fade>
        <span class="pulse" aria-hidden="true"></span>
        <p>{phase === "reading" ? "Le cartographe lit vos lieux…" : "Le cartographe dessine…"}</p>
      </div>
    {/if}
    {#if error && !preview}<p class="error center" role="alert">{error}</p>{/if}
  </div>

  <footer class="foot">
    {#if error && preview}<p class="error" role="alert">{error}</p>{/if}
    {#if missing}
      <p class="note">{missing} lieu{missing > 1 ? "x" : ""} n'a pas trouvé place : vous pourrez le{missing > 1 ? "s" : ""} poser à la main.</p>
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
      <span class="spacer"></span>
      <Button variant="ghost" size="sm" onclick={read} disabled={phase !== "ready" && !error}>
        <Icon name="wand" size={15} /> Relire le codex
      </Button>
      <Button variant="secondary" size="sm" onclick={reroll} disabled={!layout || phase !== "ready"}>
        <Icon name="dice" size={15} /> Autre tirage
      </Button>
      <Button size="md" onclick={keep} disabled={!layout || phase !== "ready"}>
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
    pointer-events: none;
  }
  .dot {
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
      border-radius: 0;
    }
  }
</style>
