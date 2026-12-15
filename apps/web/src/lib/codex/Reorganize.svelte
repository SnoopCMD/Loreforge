<script lang="ts">
  import { fade, fly } from "svelte/transition";
  import {
    ApiError,
    applyReorg,
    planReorg,
    previewReorg,
    undoReorg,
    type ReorgNode,
    type ReorgPlan,
    type ReorgPreview,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { portal } from "../ui/portal";

  // Réorganiser la bible pour la v2 (R5) : l'IA propose où ranger chaque
  // bloc, l'auteur voit le résultat et retouche, puis applique. Le texte est
  // déplacé mot pour mot ; l'ancienne organisation reste restaurable.
  let {
    bibleId,
    backupAt,
    onclose,
    ondone,
  }: {
    bibleId: string;
    backupAt: number | null;
    onclose: () => void;
    /** La bible a changé (réorganisée ou restaurée) : l'atelier recharge. */
    ondone: () => void;
  } = $props();

  let step = $state<"intro" | "planning" | "review" | "applying" | "done">("intro");
  let error = $state<string | null>(null);
  let key = $state("");
  let nodes = $state<ReorgNode[]>([]);
  let plan = $state<ReorgPlan>({ moves: [], extra_sections: [] });
  let preview = $state<ReorgPreview | null>(null);
  let previewing = $state(false);
  let restoring = $state(false);

  async function makePlan() {
    step = "planning";
    error = null;
    try {
      const res = await planReorg(bibleId);
      key = res.key;
      nodes = res.nodes;
      plan = res.plan;
      preview = res.preview;
      step = "review";
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Le plan n'a pas pu être préparé.";
      step = "intro";
    }
  }

  // ── Retouches : la destination de chaque bloc ──
  const byId = $derived(new Map(nodes.map((n) => [n.id, n])));
  const moveOf = $derived(new Map(plan.moves.map((m) => [m.id, m])));
  const targets = $derived(preview?.sections ?? []);
  const targetTitle = (k: string) => targets.find((t) => t.key === k)?.title ?? k;

  /** Destination effective d'un bloc : la sienne, sinon celle de son parent. */
  function dest(n: ReorgNode): string | null {
    const m = moveOf.get(n.id);
    if (m) return m.section;
    const p = n.parent ? byId.get(n.parent) : undefined;
    return p ? dest(p) : null;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  function setDest(n: ReorgNode, section: string) {
    const rest = plan.moves.filter((m) => m.id !== n.id);
    plan = { ...plan, moves: section ? [...rest, { id: n.id, section, under: null }] : rest };
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  }
  async function refresh() {
    previewing = true;
    try {
      preview = await previewReorg(bibleId, key, plan);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'aperçu n'a pas pu être calculé.";
    } finally {
      previewing = false;
    }
  }

  // Blocs groupés par section d'origine.
  const origins = $derived.by(() => {
    const out: Array<{ title: string; nodes: Array<ReorgNode & { depth: number }> }> = [];
    const depth = new Map<string, number>();
    for (const n of nodes) {
      const d = n.parent ? (depth.get(n.parent) ?? 0) + 1 : 0;
      depth.set(n.id, d);
      if (out[out.length - 1]?.title !== n.section_title) out.push({ title: n.section_title, nodes: [] });
      out[out.length - 1].nodes.push({ ...n, depth: d });
    }
    return out;
  });
  const moved = $derived(nodes.filter((n) => moveOf.has(n.id)).length);

  async function apply() {
    step = "applying";
    error = null;
    try {
      await applyReorg(bibleId, key, plan);
      step = "done";
      ondone();
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La réorganisation a échoué : rien n'a été modifié.";
      step = "review";
    }
  }

  async function restore() {
    restoring = true;
    error = null;
    try {
      await undoReorg(bibleId);
      ondone();
      onclose();
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La restauration a échoué.";
    } finally {
      restoring = false;
    }
  }

  const fmtDate = (t: number) =>
    new Date(t).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const kindTag = { text: "texte", heading: "titre", lead: "fiche" } as const;
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && step !== "applying" && onclose()} />

<div class="layer" use:portal>
  <div class="scrim" transition:fade={{ duration: 180 }} onclick={() => step !== "applying" && onclose()} aria-hidden="true"></div>
  <div class="modal" role="dialog" aria-modal="true" aria-label="Réorganiser la bible" transition:fly={{ y: 24, duration: 300 }}>
    <header class="top">
      <h2><Icon name="library" size={22} /> Réorganiser la bible</h2>
      <p class="sub">Ranger le texte dans les sections de l'atelier, une entité par bloc, pour que chaque fiche ait son dossier.</p>
      <button class="close" onclick={onclose} aria-label="Fermer" disabled={step === "applying"}><Icon name="close" /></button>
    </header>

    <div class="body">
      {#if error}<p class="error" role="alert" transition:fade={{ duration: 150 }}>{error}</p>{/if}

      {#if step === "intro" || step === "planning"}
        <div class="intro">
          <ul class="promises">
            <li><Icon name="check" size={16} /> <span><strong>Votre texte n'est pas réécrit.</strong> L'IA lit seulement le plan de la bible (titres et premiers mots) et propose où ranger chaque bloc ; les blocs sont déplacés mot pour mot.</span></li>
            <li><Icon name="check" size={16} /> <span><strong>Une entité, un bloc.</strong> Les fiches noyées dans une liste (« <em>Auk</em> — … ») deviennent des blocs titrés dans la section de leur type.</span></li>
            <li><Icon name="check" size={16} /> <span><strong>Vous voyez avant d'appliquer</strong>, et vous pouvez changer la destination de n'importe quel bloc.</span></li>
            <li><Icon name="check" size={16} /> <span><strong>Réversible.</strong> L'organisation actuelle est sauvegardée et restaurable d'un clic.</span></li>
          </ul>
          <div class="cta">
            <Button onclick={makePlan} disabled={step === "planning"}>
              {#if step === "planning"}<span class="spin"></span> Lecture du plan de la bible…{:else}<Icon name="sparkle" size={16} /> Préparer un plan{/if}
            </Button>
            {#if step === "planning"}<span class="hint">Une trentaine de secondes.</span>{/if}
          </div>
          {#if backupAt}
            <div class="restore">
              <p>Une réorganisation a été appliquée le {fmtDate(backupAt)}.</p>
              <Button loading={restoring} size="sm" variant="secondary" onclick={restore} disabled={restoring || step === "planning"}>
                {restoring ? "Restauration…" : "Restaurer l'organisation d'avant"}
              </Button>
            </div>
          {/if}
        </div>
      {:else if step === "done"}
        <div class="done" in:fade>
          <Icon name="check" size={34} />
          <h3>La bible est réorganisée.</h3>
          <p>Les fiches retrouvent leur texte dans leur dossier. L'ancienne organisation est sauvegardée : le bouton « Organisation de la bible », en haut de l'atelier, permet de la restaurer.</p>
          <Button onclick={onclose}>Fermer</Button>
        </div>
      {:else if preview}
        <div class="review" class:busy={previewing}>
          <section class="result">
            <h3>Après</h3>
            <p class="muted">{moved} bloc{moved > 1 ? "s" : ""} rangé{moved > 1 ? "s" : ""} par le plan · {#if preview.safe}<span class="ok">aucun mot perdu</span>{:else}<span class="bad">texte incomplet : ajustez le plan</span>{/if}</p>
            <ol class="targets">
              {#each preview.sections as s (s.key)}
                <li class:empty={!s.chars}>
                  <div class="t-head"><strong>{s.title}</strong><span>{s.chars ? `${(s.chars / 1000).toFixed(1)}k car.` : "vide"}</span></div>
                  {#if s.headings.length}
                    <ul>
                      {#each s.headings as h, i (i)}<li class="h{h.level}">{h.text}</li>{/each}
                    </ul>
                  {/if}
                </li>
              {/each}
            </ol>
          </section>

          <section class="blocks">
            <h3>Blocs de la bible actuelle</h3>
            <p class="muted">Changez la destination d'un bloc : ses sous-parties le suivent.</p>
            {#each origins as o (o.title)}
              <div class="origin">
                <p class="o-title">{o.title}</p>
                {#each o.nodes as n (n.id)}
                  {@const m = moveOf.get(n.id)}
                  <div class="row" style="--depth: {n.depth}" class:explicit={!!m}>
                    <span class="tag {n.kind}">{kindTag[n.kind]}</span>
                    <span class="label" title={n.excerpt}>{n.label}</span>
                    {#if m?.under}<span class="under">sous « {m.under} »</span>{/if}
                    <select value={m?.section ?? ""} onchange={(e) => setDest(n, e.currentTarget.value)} aria-label="Destination de {n.label}">
                      <option value="">{n.parent ? `avec son parent${dest(n) ? ` (${targetTitle(dest(n)!)})` : ""}` : "automatique"}</option>
                      {#each targets as t (t.key)}<option value={t.key}>{t.title}</option>{/each}
                    </select>
                  </div>
                {/each}
              </div>
            {/each}
          </section>
        </div>
      {/if}
    </div>

    {#if step === "review" || step === "applying"}
      <footer class="foot">
        <Button variant="ghost" onclick={makePlan} disabled={step === "applying"}>Refaire un plan</Button>
        <span class="grow"></span>
        <Button loading={step === "applying"} onclick={apply} disabled={step === "applying" || previewing || !preview?.safe}>
          {step === "applying" ? "Réorganisation…" : "Réorganiser la bible"}
        </Button>
      </footer>
    {/if}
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
    background: rgb(23 21 18 / 0.4);
  }
  .modal {
    position: fixed;
    z-index: 31;
    inset: var(--lf-space-4);
    max-width: 1100px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--lf-surface);
    border-radius: var(--lf-radius-xl);
    box-shadow: var(--lf-shadow-lg);
  }
  .top {
    position: relative;
    padding: var(--lf-space-4) var(--lf-space-6, 32px) var(--lf-space-3);
    border-bottom: 1px solid var(--lf-border);
  }
  .top h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-xl, 1.4rem);
  }
  .sub {
    margin: 4px 0 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .close {
    position: absolute;
    top: var(--lf-space-3);
    right: var(--lf-space-3);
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
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--lf-space-4) var(--lf-space-6, 32px);
  }
  .error {
    margin: 0 0 var(--lf-space-3);
    color: var(--lf-danger, #b3261e);
    font-size: var(--lf-text-sm);
  }
  .intro {
    max-width: 640px;
    margin: var(--lf-space-4) auto;
    display: grid;
    gap: var(--lf-space-4);
  }
  .promises {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .promises li {
    display: flex;
    gap: 10px;
    align-items: start;
    font-size: var(--lf-text-sm);
    line-height: 1.5;
  }
  .promises li :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--lf-accent);
  }
  .cta {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .hint,
  .muted {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .muted {
    margin: 0 0 var(--lf-space-3);
  }
  .spin {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid currentColor;
    border-right-color: transparent;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .restore {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--lf-bg);
    font-size: var(--lf-text-sm);
  }
  .restore p {
    margin: 0;
  }
  .done {
    display: grid;
    justify-items: center;
    gap: 8px;
    max-width: 520px;
    margin: var(--lf-space-6, 32px) auto;
    text-align: center;
  }
  .done :global(svg) {
    color: var(--lf-accent);
  }
  .done h3 {
    margin: 0;
    font-family: var(--lf-font-display);
  }
  .done p {
    margin: 0 0 8px;
    color: var(--lf-text-dim);
  }
  .review {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
    gap: var(--lf-space-5, 24px);
    transition: opacity 0.2s;
  }
  .review.busy .result {
    opacity: 0.6;
  }
  .review h3 {
    margin: 0 0 2px;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .ok {
    color: #2d6a3a;
  }
  .bad {
    color: var(--lf-danger, #b3261e);
  }
  .targets {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .targets > li {
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
  }
  .targets > li.empty {
    opacity: 0.55;
  }
  .t-head {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--lf-text-sm);
  }
  .t-head span {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-xs);
  }
  .targets ul {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
    columns: 2;
    column-gap: 16px;
  }
  .targets .h4 {
    padding-left: 12px;
  }
  .targets .h3 {
    color: var(--lf-text);
  }
  .origin {
    margin-bottom: var(--lf-space-3);
  }
  .o-title {
    margin: 0 0 4px;
    font-size: var(--lf-text-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--lf-text-dim);
  }
  .row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 6px;
    padding: 3px 0 3px calc(var(--depth) * 16px);
    font-size: var(--lf-text-sm);
  }
  .row:not(.explicit) .label {
    color: var(--lf-text-dim);
  }
  .tag {
    padding: 0 6px;
    border-radius: 999px;
    font-size: 10px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    background: var(--lf-bg);
    color: var(--lf-text-dim);
  }
  .tag.lead {
    background: color-mix(in srgb, var(--lf-accent) 14%, transparent);
    color: var(--lf-accent);
  }
  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .under {
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
    white-space: nowrap;
  }
  .row select {
    max-width: 210px;
    padding: 3px 6px;
    border-radius: 8px;
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-xs);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: var(--lf-space-3) var(--lf-space-6, 32px);
    border-top: 1px solid var(--lf-border);
  }
  .grow {
    flex: 1;
  }
  @media (max-width: 860px) {
    .review {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: 760px) {
    .modal {
      inset: var(--lf-space-4) 0 0;
      padding-bottom: env(safe-area-inset-bottom);
      border-radius: var(--lf-radius-xl) var(--lf-radius-xl) 0 0;
    }
    .top {
      padding-left: var(--lf-space-4);
      padding-right: var(--lf-space-4);
    }
  }
</style>
