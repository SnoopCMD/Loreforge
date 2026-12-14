<script lang="ts">
  import { untrack } from "svelte";
  import {
    ApiError,
    applyBibleEdits,
    CODEX_CHANGED,
    fixFinding,
    type BibleEdit,
    type BibleSectionFull,
    type EditPlan,
    type EntryUpdate,
    type FindingKind,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { inline } from "./md";

  /** Markdown montré mis en forme, sans les symboles : gras, italique, intertitres, puces. */
  const show = (md: string) =>
    md
      .split("\n")
      .map((l) => {
        const h = /^#{1,6}\s+(.*)$/.exec(l);
        if (h) return `<b class="h">${inline(h[1])}</b>`;
        const li = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
        if (li) return `${li[1]}• ${inline(li[2])}`;
        return inline(l.replace(/^>\s?/, ""));
      })
      .join("\n");

  // Relecture d'un plan de modifications ciblées (R5) : chaque modification
  // est montrée à sa place (le texte autour, ce qui part, ce qui arrive),
  // cochée par défaut, retouchable. Rien n'est écrit avant « Appliquer » ; le
  // serveur revérifie alors chaque passage sur le texte du moment.
  let {
    bibleId,
    plan,
    proposalId,
    applyLabel = "Appliquer",
    emptyAction,
    sectionId,
    ondone,
    oncancel,
  }: {
    bibleId: string;
    plan: EditPlan;
    /** Proposition « à trancher » à classer comme acceptée avec l'application. */
    proposalId?: string;
    applyLabel?: string;
    /** Bouton offert quand le plan n'a rien à changer (ex. « Classer sans modifier »). */
    emptyAction?: string;
    /** Section relue (analyse) : contexte des corrections demandées. */
    sectionId?: string;
    ondone: (sections: BibleSectionFull[], applied: number) => void;
    oncancel: () => void;
  } = $props();

  const KIND: Record<FindingKind, string> = {
    integration: "À intégrer",
    doublon: "Doublon",
    contradiction: "Contradiction",
    flou: "Passage flou",
    renvoi: "Renvoi cassé",
    forme: "Mise en forme",
    fiche: "Fiche à jour",
  };
  const KIND_LABEL: Record<string, string> = {
    character: "personnage",
    location: "lieu",
    faction: "faction",
    item: "objet",
    quest: "trame",
    concept: "concept",
    rule: "règle",
  };

  // Copie de travail : l'auteur peut retoucher le texte proposé.
  let items = $state(
    untrack(() => plan).findings.map((f) => ({
      ...f,
      edits: f.edits.map((e) => ({ ...e, on: true, editing: false })),
      cards: (f.entry_updates ?? []).map((u) => ({ ...u, on: true, editing: false })),
      asking: false,
      instruction: "",
      fixing: false,
      fixNote: "",
    })),
  );

  type Item = (typeof items)[number];
  // Constat sans correction (ou correction à refaire) : on la demande, avec
  // la décision de l'auteur s'il en a une. Elle remplace celle du constat.
  async function askFix(f: Item) {
    f.fixing = true;
    f.fixNote = "";
    try {
      const r = await fixFinding(bibleId, { kind: f.kind, title: f.title, explanation: f.explanation }, f.instruction.trim(), sectionId);
      const edits = r.findings.flatMap((x) => x.edits);
      const cards = r.findings.flatMap((x) => x.entry_updates ?? []);
      if (!edits.length && !cards.length) {
        f.fixNote = r.summary || "Aucune correction n'a pu être proposée : précisez votre décision.";
        return;
      }
      f.edits = edits.map((e) => ({ ...e, on: true, editing: false }));
      f.cards = cards.map((u) => ({ ...u, on: true, editing: false }));
      f.fixNote = r.dropped ? `${r.dropped} modification(s) écartée(s) : passage introuvable.` : "";
      f.asking = false;
    } catch (err) {
      f.fixNote = err instanceof ApiError ? err.message : "La correction n'a pas pu être proposée.";
    } finally {
      f.fixing = false;
    }
  }
  let busy = $state(false);
  let error = $state<string | null>(null);

  const all = $derived(items.flatMap((f) => f.edits));
  const chosen = $derived(all.filter((e) => e.on));
  const allCards = $derived(items.flatMap((f) => f.cards));
  const chosenCards = $derived(allCards.filter((c) => c.on));
  const total = $derived(chosen.length + chosenCards.length);

  function opLabel(e: BibleEdit): string {
    if (e.op === "new_section") return `Nouvelle section « ${e.new_title ?? ""} »`;
    if (e.op === "append") return `Fin de « ${e.section_title} »`;
    if (e.op === "insert_after") return `Ajout dans « ${e.section_title} »`;
    return e.text.trim() ? `Réécriture dans « ${e.section_title} »` : `Suppression dans « ${e.section_title} »`;
  }

  async function apply(empty = false) {
    busy = true;
    error = null;
    try {
      const edits: BibleEdit[] = empty
        ? []
        : chosen.map(({ on: _on, editing: _ed, ...e }) => ({ ...e }));
      const cards: EntryUpdate[] = empty
        ? []
        : chosenCards.map(({ on: _on, editing: _ed, ...c }) => ({
            ...c,
            // Les valeurs retouchées par l'auteur font foi.
            fields: c.changes.map((ch) => ({ key: ch.key, value: ch.new })),
          }));
      const r = await applyBibleEdits(bibleId, edits, proposalId, cards);
      if (r.entries?.length) window.dispatchEvent(new CustomEvent(CODEX_CHANGED, { detail: r.entries }));
      ondone(r.sections, edits.length + cards.length);
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Les modifications n'ont pas pu être appliquées.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="review">
  {#if plan.summary}<p class="summary">{plan.summary}</p>{/if}
  {#if plan.dropped}
    <p class="note">
      {plan.dropped} modification{plan.dropped > 1 ? "s" : ""} écartée{plan.dropped > 1 ? "s" : ""} : le passage visé est introuvable dans le texte.
    </p>
  {/if}

  {#if !items.length}
    <p class="empty">Rien à changer.</p>
  {/if}

  {#each items as f, fi (fi)}
    <article class="finding" data-kind={f.kind}>
      <header>
        <span class="kind">{KIND[f.kind]}</span>
        <strong>{f.title}</strong>
      </header>
      {#if f.explanation}<p class="explain">{f.explanation}</p>{/if}
      {#if !f.edits.length && !f.cards.length && f.kind !== "integration"}
        <p class="hint">Aucune correction proposée pour l'instant.</p>
      {/if}
      {#each f.edits as e, ei (ei)}
        {@const block = e.op === "insert_after" || e.op === "append"}
        <div class="edit" class:off={!e.on}>
          <label class="head">
            <input type="checkbox" bind:checked={e.on} />
            <span class="where">{opLabel(e)}</span>
            {#if e.reason}<span class="reason">— {e.reason}</span>{/if}
          </label>
          <div class="diff">
            {#if e.preview.context_before}<span class="ctx">{@html show(e.preview.context_before)}</span>{block ? "\n\n" : ""}{/if}
            {#if e.preview.removed}<del>{@html show(e.preview.removed)}</del>{/if}
            {#if e.editing}
              <textarea rows={Math.min(14, Math.max(3, e.text.split("\n").length + 1))} bind:value={e.text} aria-label="Texte proposé"></textarea>
            {:else if e.text.trim()}
              <ins>{@html show(e.text.trim())}</ins>
            {/if}
            {#if e.preview.context_after}{block ? "\n\n" : ""}<span class="ctx">{@html show(e.preview.context_after)}</span>{/if}
          </div>
          {#if e.op !== "replace" || e.text.trim() || e.editing}
            <button type="button" class="link" onclick={() => (e.editing = !e.editing)}>
              {e.editing ? "Voir l'aperçu" : "Retoucher le texte"}
            </button>
          {/if}
        </div>
      {/each}
      {#each f.cards as c, ci (ci)}
        <div class="edit card-edit" class:off={!c.on}>
          <label class="head">
            <input type="checkbox" bind:checked={c.on} />
            <span class="where">
              {c.is_new ? `Nouvelle fiche (${KIND_LABEL[c.kind] ?? c.kind}) « ${c.entry_name} »` : `Fiche « ${c.entry_name} »`}
            </span>
            {#if c.reason}<span class="reason">— {c.reason}</span>{/if}
          </label>
          <dl class="fields">
            {#if c.summary}
              <dt>Résumé</dt>
              <dd>
                {#if c.summary_old}<del>{c.summary_old}</del>{/if}
                {#if c.editing}<textarea rows="2" bind:value={c.summary} aria-label="Résumé proposé"></textarea>{:else}<ins>{c.summary}</ins>{/if}
              </dd>
            {/if}
            {#each c.changes as ch (ch.key)}
              <dt>{ch.label}</dt>
              <dd>
                {#if ch.old}<del>{ch.old}</del>{/if}
                {#if c.editing}<textarea rows={Math.min(8, ch.new.split("\n").length + 1)} bind:value={ch.new} aria-label={ch.label}></textarea>{:else}<ins>{ch.new}</ins>{/if}
              </dd>
            {/each}
            {#if c.aliases_add.length}
              <dt>Autres noms</dt>
              <dd><ins>{c.aliases_add.join(", ")}</ins></dd>
            {/if}
          </dl>
          <button type="button" class="link" onclick={() => (c.editing = !c.editing)}>
            {c.editing ? "Voir l'aperçu" : "Retoucher la fiche"}
          </button>
        </div>
      {/each}
      {#if f.asking}
        <div class="ask">
          <textarea
            rows="3"
            bind:value={f.instruction}
            placeholder="Votre décision, si besoin (ex. « garder la version du Défunt, fusionner dans le bloc Gardien mort »). Laissez vide pour laisser l'IA choisir."
            aria-label="Votre décision"
          ></textarea>
          <div class="ask-actions">
            <button type="button" class="link" onclick={() => (f.asking = false)} disabled={f.fixing}>Annuler</button>
            <Button loading={f.fixing} size="sm" onclick={() => askFix(f)} disabled={f.fixing}>
              <Icon name="wand" size={14} />
              {f.fixing ? "Rédaction…" : "Proposer"}
            </Button>
          </div>
        </div>
      {:else if f.kind !== "integration"}
        <button type="button" class="link" onclick={() => (f.asking = true)}>
          {f.edits.length || f.cards.length ? "Demander une autre correction" : "Proposer une correction"}
        </button>
      {/if}
      {#if f.fixNote}<p class="note">{f.fixNote}</p>{/if}
    </article>
  {/each}

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <footer>
    <Button variant="ghost" onclick={oncancel} disabled={busy}>Annuler</Button>
    {#if !all.length && !allCards.length && emptyAction}
      <Button loading={!!busy} onclick={() => apply(true)} disabled={busy}>{busy ? "…" : emptyAction}</Button>
    {:else if all.length || allCards.length}
      <Button loading={!!busy} onclick={() => apply()} disabled={busy || !total}>
        <Icon name="check" size={15} />
        {busy ? "Application…" : `${applyLabel} (${total})`}
      </Button>
    {/if}
  </footer>
</div>

<style>
  .review {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
  }
  .summary {
    margin: 0;
    font-size: var(--lf-text-md);
  }
  .note,
  .hint,
  .empty {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .finding {
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
    padding: var(--lf-space-3) var(--lf-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
  }
  .finding header {
    display: flex;
    align-items: baseline;
    gap: var(--lf-space-2);
    flex-wrap: wrap;
  }
  .kind {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 1px 8px;
    border-radius: var(--lf-radius-pill);
    background: var(--lf-accent-soft);
    color: var(--lf-accent-strong);
  }
  .finding[data-kind="contradiction"] .kind,
  .finding[data-kind="doublon"] .kind {
    background: color-mix(in srgb, var(--lf-danger) 14%, transparent);
    color: var(--lf-danger);
  }
  .explain {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .edit {
    border-top: 1px dashed var(--lf-border);
    padding-top: var(--lf-space-2);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .edit.off .diff {
    opacity: 0.45;
  }
  .ask {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
  }
  .ask textarea {
    width: 100%;
    font: inherit;
    font-size: var(--lf-text-sm);
    padding: var(--lf-space-2);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: inherit;
    resize: vertical;
  }
  .ask-actions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: var(--lf-space-3);
  }
  .fields {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px var(--lf-space-3);
    margin: 0;
    padding: var(--lf-space-2) var(--lf-space-3);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface-sunken);
    font-size: var(--lf-text-sm);
  }
  .fields dt {
    color: var(--lf-text-dim);
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-size: var(--lf-text-xs);
    padding-top: 2px;
  }
  .fields dd {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    white-space: pre-wrap;
  }
  .card-edit .where::before {
    content: "▣ ";
    color: var(--lf-accent);
  }
  .head {
    display: flex;
    gap: var(--lf-space-2);
    align-items: baseline;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .where {
    font-weight: 600;
  }
  .reason {
    color: var(--lf-text-dim);
  }
  .diff {
    white-space: pre-wrap;
    font-family: var(--lf-font-story);
    font-size: var(--lf-text-sm);
    line-height: 1.55;
    background: var(--lf-surface-sunken);
    border-radius: var(--lf-radius-md);
    padding: var(--lf-space-2) var(--lf-space-3);
    max-height: 22rem;
    overflow: auto;
  }
  .ctx {
    color: var(--lf-text-faint);
  }
  .diff :global(b.h) {
    font-family: var(--lf-font-display);
  }
  del {
    background: color-mix(in srgb, var(--lf-danger) 14%, transparent);
    color: var(--lf-danger);
    text-decoration: line-through;
  }
  ins {
    background: color-mix(in srgb, var(--lf-live) 18%, transparent);
    text-decoration: none;
  }
  textarea {
    display: block;
    width: 100%;
    margin: 4px 0;
    font: inherit;
    border: 1px solid var(--lf-accent);
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface);
    color: var(--lf-text);
    padding: 6px 8px;
    resize: vertical;
  }
  .link {
    align-self: flex-start;
    background: none;
    border: none;
    padding: 0;
    color: var(--lf-accent);
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .error {
    margin: 0;
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: var(--lf-space-2);
    position: sticky;
    bottom: 0;
    background: var(--lf-bg);
    padding: var(--lf-space-2) 0;
  }
</style>
