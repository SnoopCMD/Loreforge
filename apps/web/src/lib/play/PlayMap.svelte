<script lang="ts">
  import { untrack } from "svelte";
  import { fade, fly } from "svelte/transition";
  import Icon from "../ui/Icon.svelte";
  import type { CodexEntry } from "../api";
  import type { Game } from "./game.svelte";

  // Carte illustrée de l'univers, côté joueur (R5). L'image vient de
  // l'auteur ; le brouillard se lève autour des lieux déjà visités. Les lieux
  // pas encore vus restent des marques sans nom : on sait qu'il y a quelque
  // chose, pas quoi.
  let { game, canTravel, ontravel }: { game: Game; canTravel: boolean; ontravel: (name: string) => void } = $props();

  const sameName = (a: string | null | undefined, b: string | null | undefined) =>
    Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

  const placed = $derived([...game.codex.values()].filter((e) => e.kind === "location" && e.map_pos));
  const visitOf = (e: CodexEntry) => game.journal.places.find((p) => p.id === e.id || sameName(p.name, e.name)) ?? null;
  const known = $derived(placed.filter((e) => visitOf(e)));
  const unknown = $derived(placed.filter((e) => !visitOf(e)));
  const here = $derived(game.scene?.location ?? null);
  const isHere = (e: CodexEntry) => sameName(e.name, here) || e.aliases.some((a) => sameName(a, here));

  // Routes connues : un lien du codex entre deux lieux visités.
  const routes = $derived.by(() => {
    const at = new Map(known.map((e) => [e.id, e.map_pos!]));
    return game.codexLinks
      .filter((l) => at.has(l.from_id) && at.has(l.to_id))
      .map((l) => ({ id: l.id, a: at.get(l.from_id)!, b: at.get(l.to_id)! }));
  });

  // Le brouillard : un calque voilé, percé d'une clairière par lieu visité.
  // Les rayons sont en % de l'image : une clairière reste ronde quelle que
  // soit sa forme (portrait ou paysage), d'où le rapport largeur/hauteur.
  let ratio = $state(1);
  const fogMask = $derived.by(() => {
    if (!known.length) return "";
    const rx = 15;
    const ry = rx * ratio;
    return known
      .map((e) => `radial-gradient(ellipse ${rx}% ${ry}% at ${e.map_pos!.x * 100}% ${e.map_pos!.y * 100}%, transparent 35%, #000 100%)`)
      .join(", ");
  });

  let selectedId = $state<string | null>(null);
  const selected = $derived(known.find((e) => e.id === selectedId) ?? null);
  const selectedVisits = $derived(selected ? (visitOf(selected)?.visits ?? 0) : 0);

  // ── Vue zoomable : l'image remplit TOUJOURS le cadre (pas de marges,
  // quel que soit son format) ; on zoome à la molette, au pincement ou aux
  // boutons, et on se déplace en la faisant glisser. Les épingles gardent
  // leur taille : seule la toile grandit, elles restent placées en %.
  let vw = $state(0);
  let vh = $state(0);
  let nw = $state(0);
  let nh = $state(0);
  let view = $state({ s: 1, x: 0, y: 0 });
  let fitted = false;
  const MAX_ZOOM = 5;
  const cover = $derived(nw && vw ? Math.max(vw / nw, vh / nh) : 1);

  function clampView(s: number, x: number, y: number) {
    const sc = Math.min(cover * MAX_ZOOM, Math.max(cover, s));
    const w = nw * sc;
    const h = nh * sc;
    return {
      s: sc,
      x: Math.min(0, Math.max(vw - w, x)),
      y: Math.min(0, Math.max(vh - h, y)),
    };
  }
  /** Centre la vue sur un point de la carte (fractions 0..1). */
  function centerOn(fx: number, fy: number, s = view.s) {
    view = clampView(s, vw / 2 - fx * nw * s, vh / 2 - fy * nh * s);
  }
  function focusPoint(): { x: number; y: number } {
    const at = known.find(isHere)?.map_pos;
    if (at) return at;
    if (!known.length) return { x: 0.5, y: 0.5 };
    return {
      x: known.reduce((a, e) => a + e.map_pos!.x, 0) / known.length,
      y: known.reduce((a, e) => a + e.map_pos!.y, 0) / known.length,
    };
  }
  function recenter() {
    const p = focusPoint();
    centerOn(p.x, p.y, cover * 1.4);
  }
  function zoomAt(factor: number, cx = vw / 2, cy = vh / 2) {
    const s = Math.min(cover * MAX_ZOOM, Math.max(cover, view.s * factor));
    const px = (cx - view.x) / view.s;
    const py = (cy - view.y) / view.s;
    view = clampView(s, cx - px * s, cy - py * s);
  }

  // Première mise en place, puis, si le cadre change de taille (rotation,
  // fenêtre), on garde le même point au centre et le même niveau de zoom.
  let last = { vw: 0, vh: 0, cover: 1 };
  $effect(() => {
    if (!vw || !vh || !nw || !nh) return;
    const c = cover;
    untrack(() => {
      if (!fitted) {
        fitted = true;
        recenter();
      } else {
        const fx = (last.vw / 2 - view.x) / (nw * view.s);
        const fy = (last.vh / 2 - view.y) / (nh * view.s);
        centerOn(fx, fy, (view.s / last.cover) * c);
      }
      last = { vw, vh, cover: c };
    });
  });

  // Glisser pour se déplacer, pincer pour zoomer. Un vrai glissé ne doit pas
  // se transformer en clic sur une épingle ou sur le fond.
  let stageEl = $state<HTMLDivElement | null>(null);
  const pointers = new Map<number, { x: number; y: number }>();
  let origin: { x: number; y: number } | null = null;
  let pinch: { d: number; s: number } | null = null;
  let panning = $state(false);
  let swallowClick = false;
  const local = (e: PointerEvent) => {
    const r = stageEl!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };

  function down(e: PointerEvent) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 1) origin = local(e);
    if (pointers.size === 2) {
      pinch = { d: spread().d || 1, s: view.s };
      stageEl?.setPointerCapture(e.pointerId);
    }
  }
  function move(e: PointerEvent) {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const at = local(e);
    pointers.set(e.pointerId, at);
    if (pointers.size >= 2 && pinch) {
      const { d, cx, cy } = spread();
      zoomAt((pinch.s * (d / pinch.d)) / view.s, cx, cy);
      panning = true;
      return;
    }
    if (!panning && origin && Math.hypot(at.x - origin.x, at.y - origin.y) > 5) {
      panning = true;
      stageEl?.setPointerCapture(e.pointerId);
    }
    if (panning) view = clampView(view.s, view.x + at.x - prev.x, view.y + at.y - prev.y);
  }
  function up(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      if (panning) swallowClick = true;
      panning = false;
      origin = null;
    }
  }
  function guardClick(e: MouseEvent) {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  }

  // La molette zoome sur le pointeur (écouteur non passif pour bloquer le
  // défilement de la page pendant ce temps).
  $effect(() => {
    const el = stageEl;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });

  const canZoomIn = $derived(view.s < cover * MAX_ZOOM - 1e-6);
  const canZoomOut = $derived(view.s > cover + 1e-6);
</script>

<div class="play-map">
  <div class="frame">
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="stage"
      class:panning
      bind:this={stageEl}
      bind:clientWidth={vw}
      bind:clientHeight={vh}
      onclick={() => (selectedId = null)}
      onclickcapture={guardClick}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
    >
      <div
        class="canvas"
        class:ready={nw > 0}
        style="width: {nw * view.s}px; height: {nh * view.s}px; transform: translate({view.x}px, {view.y}px)"
      >
        <img
          src={game.worldMap?.image_url}
          alt="Carte de l'univers"
          draggable="false"
          onload={(e) => {
            const img = e.currentTarget as HTMLImageElement;
            if (!img.naturalHeight) return;
            nw = img.naturalWidth;
            nh = img.naturalHeight;
            ratio = nw / nh;
          }}
        />
        <div class="fog" style={fogMask ? `mask-image: ${fogMask}; -webkit-mask-image: ${fogMask}` : ""}></div>
        <svg class="routes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {#each routes as r (r.id)}
            <line x1={r.a.x * 100} y1={r.a.y * 100} x2={r.b.x * 100} y2={r.b.y * 100} />
          {/each}
        </svg>

        {#each unknown as e (e.id)}
          <span class="mystery" style="left: {e.map_pos!.x * 100}%; top: {e.map_pos!.y * 100}%" aria-hidden="true">?</span>
        {/each}

        {#each known as e (e.id)}
          <button
            type="button"
            class="pin"
            class:here={isHere(e)}
            class:on={selectedId === e.id}
            style="left: {e.map_pos!.x * 100}%; top: {e.map_pos!.y * 100}%"
            onclick={(ev) => {
              ev.stopPropagation();
              selectedId = selectedId === e.id ? null : e.id;
            }}
            aria-label={isHere(e) ? `${e.name}, vous êtes ici` : e.name}
          >
            <span class="dot" aria-hidden="true">
              {#if e.image_url}<img src={e.image_url} alt="" />{:else}<Icon name="pin" size={13} />{/if}
            </span>
            <span class="label">{e.name}</span>
          </button>
        {/each}
      </div>

      <div class="zoom" onpointerdown={(e) => e.stopPropagation()}>
        <button type="button" aria-label="Zoomer" disabled={!canZoomIn} onclick={(e) => (e.stopPropagation(), zoomAt(1.4))}>+</button>
        <button type="button" aria-label="Dézoomer" disabled={!canZoomOut} onclick={(e) => (e.stopPropagation(), zoomAt(1 / 1.4))}>−</button>
        <button type="button" aria-label="Recentrer sur ma position" onclick={(e) => (e.stopPropagation(), recenter())}><Icon name="pin" size={14} /></button>
      </div>
    </div>

    {#if selected}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="card" transition:fly={{ y: 10, duration: 180 }} onclick={(ev) => ev.stopPropagation()}>
        {#if selected.image_url}<div class="card-art" style="background-image: url('{selected.image_url}')"></div>{/if}
        <div class="card-body">
          <p class="card-name">{selected.name}</p>
          {#if selected.summary}<p class="card-note">{selected.summary}</p>{/if}
          <p class="card-meta">{selectedVisits > 1 ? `${selectedVisits} visites` : "Visité une fois"}</p>
          {#if isHere(selected)}
            <p class="card-here"><Icon name="pin" size={14} /> Vous êtes ici</p>
          {:else}
            <button type="button" class="go" disabled={!canTravel} onclick={() => ontravel(selected.name)}>
              <Icon name="arrow" size={15} /> Y aller
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </div>
  {#if !known.length}
    <p class="note" in:fade>La carte se dévoilera à mesure que vous visiterez ses lieux.</p>
  {:else}
    <p class="note">Faites glisser pour vous déplacer, molette ou pincement pour zoomer.</p>
  {/if}
</div>

<style>
  .play-map {
    margin-bottom: var(--lf-space-5, 24px);
  }
  .frame {
    position: relative;
    container-type: inline-size;
    overflow: hidden;
    border-radius: var(--lf-radius-lg, 16px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
  }
  /* Le cadre a une taille fixe ; l'image le couvre entièrement, puis se
     zoome et se déplace dedans. */
  .stage {
    position: relative;
    height: clamp(300px, 62vh, 680px);
    overflow: hidden;
    user-select: none;
    touch-action: none;
    cursor: grab;
  }
  .stage.panning {
    cursor: grabbing;
  }
  .canvas {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
    opacity: 0;
  }
  .canvas.ready {
    opacity: 1;
    transition: opacity 0.2s;
  }
  .canvas > img {
    display: block;
    width: 100%;
    height: 100%;
    user-select: none;
    -webkit-user-drag: none;
  }
  .zoom {
    position: absolute;
    top: 10px;
    right: 10px;
    display: grid;
    gap: 4px;
  }
  .zoom button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid var(--lf-border);
    background: color-mix(in srgb, var(--lf-bg) 85%, transparent);
    backdrop-filter: blur(4px);
    color: var(--lf-text);
    font: inherit;
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
  }
  .zoom button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .fog {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: color-mix(in srgb, var(--lf-bg) 62%, transparent);
    backdrop-filter: blur(3px) grayscale(0.7);
    mask-composite: intersect;
    -webkit-mask-composite: source-in;
  }
  .routes {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .routes line {
    stroke: var(--lf-accent, #c9a45c);
    stroke-width: 2;
    stroke-dasharray: 6 5;
    vector-effect: non-scaling-stroke;
    opacity: 0.85;
  }
  .mystery {
    position: absolute;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    font-size: 12px;
    font-weight: 700;
    color: var(--lf-text-dim);
    border: 1px dashed var(--lf-text-dim);
    background: color-mix(in srgb, var(--lf-bg) 70%, transparent);
    opacity: 0.75;
  }
  .pin {
    position: absolute;
    transform: translate(-50%, -14px);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text);
    cursor: pointer;
  }
  .dot {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    overflow: hidden;
    border-radius: 50%;
    color: var(--lf-bg);
    background: var(--lf-accent, #c9a45c);
    border: 2px solid var(--lf-bg);
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.5);
    transition: transform 0.15s;
  }
  .dot img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .pin:hover .dot,
  .pin.on .dot,
  .pin:focus-visible .dot {
    transform: scale(1.15);
  }
  .pin.here .dot {
    animation: here 2.2s ease-out infinite;
  }
  @keyframes here {
    0% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--lf-accent, #c9a45c) 70%, transparent);
    }
    70% {
      box-shadow: 0 0 0 14px transparent;
    }
    100% {
      box-shadow: 0 0 0 0 transparent;
    }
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
  .card {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 12px;
    max-width: 420px;
    display: flex;
    gap: var(--lf-space-3);
    padding: var(--lf-space-3);
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.45);
  }
  .card-art {
    flex: none;
    width: 84px;
    border-radius: var(--lf-radius-sm, 8px);
    background-size: cover;
    background-position: center;
  }
  .card-body {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .card-name {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .card-note,
  .card-meta {
    margin: 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .card-here {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin: 4px 0 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-accent, #c9a45c);
  }
  .go {
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid var(--lf-accent, #c9a45c);
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .go:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  /* Sur un téléphone, la carte est petite : la fiche passe dessous. */
  @container (max-width: 560px) {
    .card {
      position: static;
      max-width: none;
      margin: 0;
      border-width: 1px 0 0;
      border-radius: 0;
      box-shadow: none;
    }
  }
  .note {
    margin: var(--lf-space-2) 0 0;
    text-align: center;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
</style>
