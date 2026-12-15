<script lang="ts">
  import { untrack } from "svelte";
  import { fade, fly } from "svelte/transition";
  import { ApiError, mergeEntries, type CodexEntry, type CodexKind, type CodexKindSpec } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { portal } from "../ui/portal";
  import { KIND_LOOK } from "./kinds";

  // Fusion de fiches : l'auteur choisit celle qu'on garde, le nom et le type
  // finaux. Le serveur ne réécrit rien : les autres noms deviennent des alias,
  // les textes distincts s'ajoutent, liens et images suivent.
  let {
    bibleId,
    entries,
    kinds,
    onclose,
    ondone,
  }: {
    bibleId: string;
    entries: CodexEntry[];
    kinds: CodexKindSpec[];
    onclose: () => void;
    ondone: (entry: CodexEntry, removed: string[]) => void;
  } = $props();

  // Par défaut, on garde la fiche la plus remplie (une validée d'abord).
  const best = (list: CodexEntry[]) =>
    [...list].sort(
      (a, b) =>
        Number(b.status === "canon") - Number(a.status === "canon") ||
        b.completeness - a.completeness ||
        b.summary.length + b.body_md.length - (a.summary.length + a.body_md.length),
    )[0];
  // La liste est fixée à l'ouverture de la fenêtre.
  const initial = untrack(() => best(entries));
  let intoId = $state(initial.id);
  let name = $state(initial.name);
  let kind = $state<CodexKind>(initial.kind);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const into = $derived(entries.find((e) => e.id === intoId) ?? initial);
  const others = $derived(entries.filter((e) => e.id !== intoId));
  const kindLabel = (k: CodexKind) => kinds.find((s) => s.kind === k)?.label ?? k;

  function choose(e: CodexEntry) {
    intoId = e.id;
    name = e.name;
    kind = e.kind;
  }

  async function submit() {
    if (!name.trim()) return;
    busy = true;
    error = null;
    try {
      const res = await mergeEntries(bibleId, { ids: entries.map((e) => e.id), into: intoId, name: name.trim(), kind });
      ondone(res.entry, res.removed);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La fusion a échoué.";
      busy = false;
    }
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && !busy && onclose()} />

<div class="layer" use:portal>
  <div class="scrim" transition:fade={{ duration: 180 }} onclick={() => !busy && onclose()} aria-hidden="true"></div>
  <div class="modal" role="dialog" aria-modal="true" aria-label="Fusionner des fiches" transition:fly={{ y: 24, duration: 300 }}>
    <header class="top">
      <h2><Icon name="link" size={20} /> Fusionner {entries.length} fiches</h2>
      <p class="sub">Elles n'en feront plus qu'une. Rien n'est réécrit ni perdu.</p>
      <button class="close" onclick={onclose} aria-label="Fermer" disabled={busy}><Icon name="close" /></button>
    </header>

    <div class="body">
      {#if error}<p class="error" role="alert">{error}</p>{/if}

      <p class="label" id="keep-label">Fiche de base</p>
      <ul class="choices" role="radiogroup" aria-labelledby="keep-label">
        {#each entries as e (e.id)}
          {@const look = KIND_LOOK[e.kind]}
          <li>
            <label class="choice" class:on={e.id === intoId} style="--tint: {look.tint}">
              <input type="radio" name="into" checked={e.id === intoId} onchange={() => choose(e)} />
              <span class="thumb">
                {#if e.image_url}<img src={e.image_url} alt="" />{:else}<Icon name={look.icon} size={18} />{/if}
              </span>
              <span class="what">
                <span class="meta">{kindLabel(e.kind)}{#if e.status === "draft"} · brouillon{/if}</span>
                <strong>{e.name}</strong>
                <span class="summary">{e.summary || "Pas de résumé."}</span>
              </span>
            </label>
          </li>
        {/each}
      </ul>

      <div class="final">
        <label>
          <span class="label">Nom</span>
          <input bind:value={name} maxlength={120} />
        </label>
        <label>
          <span class="label">Type</span>
          <select bind:value={kind}>
            {#each kinds as k (k.kind)}<option value={k.kind}>{k.label}</option>{/each}
          </select>
        </label>
      </div>

      <ul class="rules">
        <li><Icon name="check" size={15} /> Le résumé de « {into.name} » est gardé ; les autres résumés et textes s'ajoutent à la suite.</li>
        <li><Icon name="check" size={15} /> {others.map((o) => `« ${o.name} »`).join(", ")} {others.length > 1 ? "deviennent des alias" : "devient un alias"} : le MJ et les dossiers les reconnaissent toujours.</li>
        <li><Icon name="check" size={15} /> Liens, images de référence et portrait passent à la fiche fusionnée.</li>
        {#if entries.some((e) => e.status === "canon")}
          <li><Icon name="check" size={15} /> Une des fiches est validée : la fiche fusionnée le reste.</li>
        {:else}
          <li><Icon name="check" size={15} /> La fiche fusionnée reste un brouillon, à relire puis valider.</li>
        {/if}
      </ul>
    </div>

    <footer class="foot">
      <Button variant="ghost" onclick={onclose} disabled={busy}>Annuler</Button>
      <Button onclick={submit} disabled={busy || !name.trim()}>
        {#if busy}<span class="spin"></span> Fusion…{:else}<Icon name="link" size={16} /> Fusionner{/if}
      </Button>
    </footer>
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
    top: 50%;
    left: 50%;
    translate: -50% -50%;
    width: min(620px, calc(100vw - 2 * var(--lf-space-4)));
    max-height: calc(100dvh - 2 * var(--lf-space-4));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--lf-surface);
    border-radius: var(--lf-radius-xl);
    box-shadow: var(--lf-shadow-lg);
  }
  .top {
    position: relative;
    padding: var(--lf-space-4) var(--lf-space-5, 24px) var(--lf-space-3);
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
    padding: var(--lf-space-4) var(--lf-space-5, 24px);
  }
  .error {
    margin: 0 0 var(--lf-space-3);
    padding: 10px 14px;
    border-radius: 10px;
    background: color-mix(in srgb, var(--lf-danger, #b3261e) 10%, transparent);
    color: var(--lf-danger, #b3261e);
    font-size: var(--lf-text-sm);
  }
  .label {
    display: block;
    margin: 0 0 6px;
    font-size: var(--lf-text-xs, 0.75rem);
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--lf-text-dim);
  }
  .choices {
    display: grid;
    gap: 8px;
    margin: 0 0 var(--lf-space-4);
    padding: 0;
    list-style: none;
  }
  .choice {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--lf-border);
    border-radius: 12px;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }
  .choice:hover {
    background: var(--lf-bg);
  }
  .choice.on {
    border-color: var(--lf-accent);
    background: color-mix(in srgb, var(--lf-accent) 6%, transparent);
  }
  .choice input {
    accent-color: var(--lf-accent);
  }
  .thumb {
    flex: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    overflow: hidden;
    border-radius: 9px;
    background: var(--tint);
    color: rgb(255 255 255 / 0.85);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .what {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .meta {
    font-size: var(--lf-text-xs, 0.75rem);
    color: var(--lf-text-dim);
  }
  .what strong {
    font-family: var(--lf-font-display);
    font-size: 1.05rem;
  }
  .summary {
    overflow: hidden;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .final {
    display: grid;
    grid-template-columns: 1fr 180px;
    gap: var(--lf-space-3);
    margin-bottom: var(--lf-space-4);
  }
  .final input,
  .final select {
    width: 100%;
    padding: 9px 12px;
    border: 1px solid var(--lf-border);
    border-radius: 10px;
    background: var(--lf-surface);
    font: inherit;
  }
  .rules {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .rules li {
    display: flex;
    gap: 8px;
    align-items: flex-start;
  }
  .rules :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--lf-accent);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--lf-space-2);
    padding: var(--lf-space-3) var(--lf-space-5, 24px);
    border-top: 1px solid var(--lf-border);
  }
  .spin {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      rotate: 360deg;
    }
  }
</style>
