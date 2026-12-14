<script lang="ts">
  import { fade, slide } from "svelte/transition";
  import {
    ApiError,
    decideProposal,
    planIntegration,
    updateEntry,
    type CanonProposal,
    type EditPlan,
    type CodexEntry,
    type CodexKindSpec,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { KIND_LOOK } from "./kinds";
  import { gapsOf, matchEntries } from "./inbox";
  import EditReview from "./EditReview.svelte";

  // Boîte « À faire » de l'atelier (R5) : une seule file pour tout ce que
  // l'auteur doit trancher — inventions des parties, réponses aux zones
  // floues, retours, fiches extraites — puis les zones floues du codex,
  // calculées sans IA depuis les fiches elles-mêmes.
  let {
    bibleId,
    proposals,
    entries,
    kinds,
    hasMap,
    onproposals,
    onsaved,
    onreview,
    onopen,
  }: {
    bibleId: string;
    proposals: CanonProposal[];
    entries: CodexEntry[];
    kinds: CodexKindSpec[];
    hasMap: boolean;
    onproposals: (p: CanonProposal[]) => void;
    onsaved: (entry: CodexEntry) => void;
    onreview: (accept: string[], reject: string[]) => Promise<void>;
    onopen: (entryId: string, field?: string) => void;
  } = $props();

  const SOURCE: Record<CanonProposal["source"], { label: string; icon: "sparkle" | "quest" | "talk" }> = {
    auto: { label: "Inventé en partie", icon: "sparkle" },
    gap: { label: "Réponse à une zone floue", icon: "quest" },
    comment: { label: "Votre retour", icon: "talk" },
  };
  const AXIS: Record<string, string> = {
    cosmology: "Cosmologie",
    characters: "Personnages",
    plots: "Intrigues",
    tone: "Ton",
    geography: "Géographie",
  };

  const canon = $derived(entries.filter((e) => e.status === "canon"));
  const drafts = $derived(entries.filter((e) => e.status === "draft"));
  const byId = $derived(new Map(entries.map((e) => [e.id, e])));
  const sortedCanon = $derived([...canon].sort((a, b) => a.name.localeCompare(b.name, "fr")));

  // Par proposition : texte en cours d'édition et fiche choisie. La fiche
  // reconnue dans le texte est proposée d'office ; « » = aucune.
  let edits = $state<Record<string, string>>({});
  let targets = $state<Record<string, string>>({});
  let editing = $state<string | null>(null);
  let busy = $state<string | null>(null);
  let error = $state<string | null>(null);
  let done = $state<string | null>(null);

  function matches(p: CanonProposal) {
    return matchEntries(`${p.content_md}\n${p.source_comment ?? ""}`, canon);
  }
  function targetOf(p: CanonProposal): string {
    return targets[p.id] ?? matches(p)[0]?.id ?? "";
  }
  const textOf = (p: CanonProposal) => edits[p.id] ?? p.content_md;

  // Groupées par partie, la plus récente d'abord.
  const groups = $derived.by(() => {
    const m = new Map<string, CanonProposal[]>();
    for (const p of proposals) m.set(p.session_id, [...(m.get(p.session_id) ?? []), p]);
    return [...m.entries()]
      .map(([sid, items]) => ({ sid, items, at: Math.max(...items.map((i) => i.created_at)) }))
      .sort((a, b) => b.at - a.at);
  });
  const dateFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  function say(msg: string) {
    done = msg;
    setTimeout(() => done === msg && (done = null), 3500);
  }

  // Accepter = préparer l'intégration à sa place dans la bible, puis la
  // relire (EditReview) avant que rien ne soit écrit.
  let plans = $state<Record<string, EditPlan>>({});

  async function accept(p: CanonProposal) {
    busy = p.id;
    error = null;
    const text = textOf(p).trim();
    const origin =
      p.source === "gap"
        ? `L'auteur répond à une question sur une zone floue de son univers${p.source_comment ? ` (« ${p.source_comment} »)` : ""}.`
        : p.source === "comment"
          ? "Elle vient d'un retour de l'auteur après une partie ; il l'a validée."
          : "Le meneur de jeu l'a inventée en cours de partie ; l'auteur l'a validée.";
    try {
      plans[p.id] = await planIntegration(bibleId, text, origin);
      editing = null;
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'intégration n'a pas pu être préparée.";
    } finally {
      busy = null;
    }
  }

  async function accepted(p: CanonProposal, sections: { title: string }[]) {
    const text = textOf(p).trim();
    delete plans[p.id];
    try {
      // La fiche rattachée garde la trace, dans ses notes : c'est là que
      // l'auteur la retrouvera en relisant l'élément.
      const entry = byId.get(targetOf(p));
      if (entry) {
        const note = `${entry.body_md.trim() ? `${entry.body_md.trim()}\n\n` : ""}**Établi en partie :** ${text}`;
        onsaved(await updateEntry(bibleId, entry.id, { body_md: note }));
      }
      onproposals(proposals.filter((x) => x.id !== p.id));
      const where = sections.map((s) => s.title).join(", ");
      say(
        `${where ? `Intégré à la bible (${where})` : "Classé"}${entry ? ` et noté dans la fiche « ${entry.name} »` : ""}.`,
      );
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La fiche n'a pas pu être mise à jour.";
    }
  }

  async function reject(p: CanonProposal) {
    busy = p.id;
    error = null;
    try {
      await decideProposal(bibleId, p.id, "reject");
      onproposals(proposals.filter((x) => x.id !== p.id));
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'élément n'a pas pu être écarté.";
    } finally {
      busy = null;
    }
  }

  async function review(id: string, keep: boolean) {
    busy = id;
    error = null;
    try {
      await onreview(keep ? [id] : [], keep ? [] : [id]);
    } finally {
      busy = null;
    }
  }

  // ── Zones floues : fiches canon, les moins remplies d'abord ──
  const holes = $derived(
    canon
      .map((e) => ({ e, gaps: gapsOf(e, kinds, hasMap) }))
      .filter((x) => x.gaps.length)
      .sort((a, b) => a.e.completeness - b.e.completeness || b.gaps.length - a.gaps.length),
  );
  let showAll = $state(false);
  const HOLES_SHOWN = 8;
  const totalGaps = $derived(holes.reduce((n, h) => n + h.gaps.length, 0));
</script>

<div class="inbox">
  {#if error}<p class="error" role="alert" transition:fade={{ duration: 150 }}>{error}</p>{/if}
  {#if done}<p class="done" transition:fade={{ duration: 150 }}><Icon name="check" size={14} /> {done}</p>{/if}

  <section class="block">
    <header class="block-head">
      <h2><Icon name="flag" size={18} /> À trancher</h2>
      <p>
        Ce que les parties ont inventé et ce que vous avez répondu ou commenté : acceptez pour l'ajouter au canon
        que lit le MJ, et à la fiche concernée.
      </p>
    </header>

    {#if !proposals.length && !drafts.length}
      <p class="empty"><Icon name="check" size={16} /> Rien à trancher. Les inventions de vos prochaines parties arriveront ici.</p>
    {/if}

    {#each groups as g (g.sid)}
      <div class="group">
        <p class="group-title">Partie du {dateFmt.format(g.at)}</p>
        {#each g.items as p (p.id)}
          {@const src = SOURCE[p.source] ?? SOURCE.auto}
          {@const found = matches(p)}
          {@const tid = targetOf(p)}
          <article class="item" class:busy={busy === p.id} out:slide={{ duration: 200 }}>
            <p class="meta">
              <span class="src"><Icon name={src.icon} size={13} /> {src.label}</span>
              <span class="axis">{AXIS[p.axis] ?? p.axis}</span>
            </p>
            {#if p.source_comment}
              <p class="context">{p.source === "gap" ? "Question : " : "Vous : "}{p.source_comment}</p>
            {/if}
            {#if plans[p.id]}
              <div class="plan">
                <EditReview
                  {bibleId}
                  plan={plans[p.id]}
                  proposalId={p.id}
                  applyLabel="Intégrer"
                  emptyAction="Classer sans modifier la bible"
                  oncancel={() => delete plans[p.id]}
                  ondone={(sections) => accepted(p, sections)}
                />
              </div>
            {:else if editing === p.id}
              <!-- svelte-ignore a11y_autofocus -->
              <textarea
                rows="4"
                autofocus
                value={textOf(p)}
                oninput={(e) => (edits[p.id] = e.currentTarget.value)}
                aria-label="Texte à canoniser"
              ></textarea>
            {:else}
              <p class="text">{textOf(p)}</p>
            {/if}
            <div class="actions" class:hidden={!!plans[p.id]}>
              <label class="attach">
                <span>Fiche</span>
                <select value={tid} onchange={(e) => (targets[p.id] = e.currentTarget.value)}>
                  <option value="">Aucune</option>
                  {#if found.length}
                    <optgroup label="Nommées dans le texte">
                      {#each found as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
                    </optgroup>
                  {/if}
                  <optgroup label="Toutes les fiches">
                    {#each sortedCanon as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
                  </optgroup>
                </select>
              </label>
              <span class="grow"></span>
              <Button size="sm" variant="ghost" onclick={() => reject(p)} disabled={busy === p.id}>Rejeter</Button>
              {#if editing !== p.id}
                <Button size="sm" variant="secondary" onclick={() => (editing = p.id)} disabled={busy === p.id}>
                  <Icon name="edit" size={14} /> Éditer
                </Button>
              {/if}
              <Button size="sm" onclick={() => accept(p)} disabled={busy === p.id || !textOf(p).trim()}>
                <Icon name="check" size={14} /> {busy === p.id ? "Préparation…" : "Accepter"}
              </Button>
            </div>
          </article>
        {/each}
      </div>
    {/each}

    {#if drafts.length}
      <div class="group">
        <p class="group-title">Fiches extraites de la bible</p>
        {#each drafts as d (d.id)}
          {@const look = KIND_LOOK[d.kind]}
          <article class="item draft" class:busy={busy === d.id} out:slide={{ duration: 200 }}>
            <button type="button" class="draft-name" style="--tint: {look.tint}" onclick={() => onopen(d.id)}>
              <Icon name={look.icon} size={15} />
              <strong>{d.name}</strong>
              {#if d.summary}<span>{d.summary}</span>{/if}
            </button>
            <div class="actions">
              <Button size="sm" variant="ghost" onclick={() => review(d.id, false)} disabled={busy === d.id}>Écarter</Button>
              <Button size="sm" onclick={() => review(d.id, true)} disabled={busy === d.id}>
                <Icon name="check" size={14} /> Valider
              </Button>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </section>

  <section class="block">
    <header class="block-head">
      <h2><Icon name="bulb" size={18} /> Zones floues</h2>
      <p>
        {#if totalGaps}
          {totalGaps} champ{totalGaps > 1 ? "s" : ""} à compléter. Ce que la fiche ne dit pas, le MJ l'invente en
          partie : remplissez ce qui compte pour vous.
        {:else}
          Toutes les fiches sont complètes.
        {/if}
      </p>
    </header>
    <ul class="holes">
      {#each showAll ? holes : holes.slice(0, HOLES_SHOWN) as h (h.e.id)}
        {@const look = KIND_LOOK[h.e.kind]}
        <li style="--tint: {look.tint}">
          <button type="button" class="hole-name" onclick={() => onopen(h.e.id)}>
            <Icon name={look.icon} size={15} />
            <span>{h.e.name}</span>
            <span class="meter" title="Fiche remplie à {Math.round(h.e.completeness * 100)} %">
              <span style="width: {h.e.completeness * 100}%"></span>
            </span>
          </button>
          <span class="chips">
            {#each h.gaps as gap (gap.key)}
              <button type="button" class="chip" onclick={() => onopen(h.e.id, gap.key)}>{gap.label}</button>
            {/each}
          </span>
        </li>
      {/each}
    </ul>
    {#if holes.length > HOLES_SHOWN}
      <button type="button" class="more" onclick={() => (showAll = !showAll)}>
        {showAll ? "Réduire" : `Voir les ${holes.length} fiches`}
      </button>
    {/if}
  </section>
</div>

<style>
  .inbox {
    display: grid;
    gap: var(--lf-space-5, 28px);
  }
  .error,
  .done {
    margin: 0;
    font-size: var(--lf-text-sm);
  }
  .error {
    color: var(--lf-danger, #b3261e);
  }
  .done {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--lf-accent);
  }
  .block {
    display: grid;
    gap: var(--lf-space-3);
  }
  .block-head h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-xl, 1.4rem);
  }
  .block-head p {
    margin: 4px 0 0;
    max-width: 68ch;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .empty {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: var(--lf-space-3) var(--lf-space-4);
    border-radius: var(--lf-radius-md, 12px);
    border: 1px dashed var(--lf-border);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .group {
    display: grid;
    gap: var(--lf-space-2);
  }
  .group-title {
    margin: var(--lf-space-2) 0 0;
    font-size: var(--lf-text-xs);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--lf-text-dim);
  }
  .item {
    display: grid;
    gap: 8px;
    padding: var(--lf-space-3) var(--lf-space-4);
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    transition: opacity 0.15s;
  }
  .item.busy {
    opacity: 0.6;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin: 0;
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .src {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--lf-accent);
  }
  .context {
    margin: 0;
    padding-left: 10px;
    border-left: 2px solid var(--lf-border);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    font-style: italic;
  }
  .text {
    margin: 0;
    line-height: 1.55;
    white-space: pre-line;
  }
  textarea {
    width: 100%;
    padding: 8px 10px;
    border-radius: var(--lf-radius-md, 10px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
    line-height: 1.5;
    resize: vertical;
  }
  .actions.hidden {
    display: none;
  }
  .plan {
    margin-top: var(--lf-space-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .grow {
    flex: 1;
  }
  .attach {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .attach select {
    max-width: 220px;
    padding: 4px 8px;
    border-radius: 8px;
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
  }
  .item.draft {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }
  .draft-name {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .draft-name :global(svg) {
    flex: none;
    align-self: center;
    color: var(--tint);
  }
  .draft-name span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .holes {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .holes li {
    display: grid;
    grid-template-columns: minmax(160px, 240px) minmax(0, 1fr);
    gap: var(--lf-space-3);
    align-items: center;
    padding: 6px 10px;
    border-radius: 10px;
  }
  .holes li:hover {
    background: var(--lf-surface);
  }
  @media (max-width: 640px) {
    .holes li {
      grid-template-columns: 1fr;
      gap: 4px;
    }
  }
  .hole-name {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }
  .hole-name :global(svg) {
    flex: none;
    color: var(--tint);
  }
  .hole-name > span:first-of-type {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .meter {
    flex: none;
    width: 40px;
    height: 4px;
    margin-left: auto;
    border-radius: 2px;
    background: var(--lf-border);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--tint);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .chip {
    padding: 2px 9px;
    border-radius: 999px;
    border: 1px dashed var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .chip:hover {
    border-style: solid;
    border-color: var(--tint);
    color: var(--lf-text);
  }
  .more {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
