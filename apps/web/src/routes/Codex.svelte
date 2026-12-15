<script lang="ts">
  import { flip } from "svelte/animate";
  import { fade, fly } from "svelte/transition";
  import {
    ApiError,
    CODEX_CHANGED,
    createEntry,
    extractCodex,
    getBible,
    getCodex,
    getReorgStatus,
    listMoodboards,
    listPendingProposals,
    reviewDrafts,
    type Codex,
    type Moodboard,
    type CanonProposal,
    type CodexEntry,
    type CodexKind,
    type CodexLink,
  } from "../lib/api";
  import EntrySheet from "../lib/codex/EntrySheet.svelte";
  import MapEditor from "../lib/codex/MapEditor.svelte";
  import References from "../lib/codex/References.svelte";
  import Inbox from "../lib/codex/Inbox.svelte";
  import Overview from "../lib/codex/Overview.svelte";
  import WritingModal from "../lib/codex/WritingModal.svelte";
  import Dossier from "../lib/codex/Dossier.svelte";
  import Plots from "../lib/codex/Plots.svelte";
  import Reorganize from "../lib/codex/Reorganize.svelte";
  import MergeModal from "../lib/codex/MergeModal.svelte";
  import Bible from "../lib/codex/Bible.svelte";
  import TimelineView from "../lib/codex/Timeline.svelte";
  import { findDupes } from "../lib/codex/dupes";
  import { KIND_LOOK } from "../lib/codex/kinds";
  import Button from "../lib/ui/Button.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import { XREF_EVENT, onXrefClick, type XrefTarget } from "../lib/codex/xref";

  // Atelier d'un univers, volet Codex : les entrées typées de la bible,
  // l'extraction assistée et sa validation en lot, la fiche de chaque entrée.
  let { id }: { id: string } = $props();

  let title = $state("");
  let codex = $state<Codex | null>(null);
  let loadError = $state<string | null>(null);

  // Tableaux de références (R5) : chargés à part, une erreur ici ne doit pas
  // empêcher d'ouvrir le codex.
  let boards = $state<Moodboard[]>([]);
  // Boîte canon (R5) : inventions des parties en attente.
  let proposals = $state<CanonProposal[]>([]);
  // Champ à mettre en avant quand on ouvre une fiche depuis « Zones floues ».
  let focusField = $state<string | null>(null);
  // Session d'écriture (modale) : ouverte depuis l'en-tête ou la vue d'ensemble.
  let writingOpen = $state<{ thread?: string; text?: string } | null>(null);
  // La vue d'ensemble se recharge quand on revient d'une session d'écriture.
  let overviewKey = $state(0);
  // Dossier ouvert (fiche), et sa clé de rechargement après une session d'écriture.
  let dossierId = $state<string | null>(null);
  let dossierKey = $state(0);
  // Réorganisation de la bible (R5) : la bible garde-t-elle sa structure v1 ?
  let reorg = $state<{ needed: boolean; backup_at: number | null } | null>(null);
  let reorgOpen = $state(false);
  const dossierEntry = $derived(codex?.entries.find((e) => e.id === dossierId) ?? null);

  function openEntry(entryId: string, field?: string) {
    if (field === "map") return setView("map");
    focusField = field ?? null;
    selectedId = entryId;
  }

  async function load() {
    try {
      const [bible, data] = await Promise.all([getBible(id), getCodex(id)]);
      title = bible.title;
      codex = data;
      listMoodboards(id).then((b) => (boards = b), () => {});
      listPendingProposals(id).then((p) => (proposals = p), () => {});
      getReorgStatus(id).then((r) => (reorg = r), () => {});
    } catch (err) {
      loadError = err instanceof ApiError && err.status === 404 ? "Cet univers est introuvable." : "Chargement impossible.";
    }
  }
  void load();

  // ── Volet : les fiches, la carte du monde ou la galerie d'images (R5) ──
  type View = "overview" | "bible" | "timeline" | "cards" | "plots" | "map" | "gallery" | "inbox";
  const VIEW_PATH: Record<View, string> = {
    overview: "",
    bible: "/codex/bible",
    timeline: "/codex/frise",
    cards: "/codex/fiches",
    plots: "/codex/trames",
    map: "/codex/carte",
    gallery: "/codex/galerie",
    inbox: "/codex/a-faire",
  };
  let view = $state<View>(
    location.hash.endsWith("/carte")
      ? "map"
      : location.hash.endsWith("/galerie")
        ? "gallery"
        : location.hash.endsWith("/a-faire")
          ? "inbox"
          : location.hash.endsWith("/fiches")
            ? "cards"
            : location.hash.endsWith("/trames")
              ? "plots"
              : location.hash.endsWith("/bible")
                ? "bible"
                : location.hash.endsWith("/frise")
                  ? "timeline"
                : "overview",
  );
  function setView(v: View) {
    view = v;
    // Garde le volet au rechargement, sans empiler d'historique.
    history.replaceState(null, "", `#/univers/${id}${VIEW_PATH[v]}`);
  }
  // Sur téléphone, la bande des volets défile : le volet actif reste visible.
  $effect(() => {
    void view;
    requestAnimationFrame(() =>
      document.querySelector(".views .on")?.scrollIntoView({ inline: "nearest", block: "nearest" }),
    );
  });

  // Lien interne suivi hors de l'onglet Bible (dossier, fiche…) : on y va.
  let xrefFocus = $state<XrefTarget | null>(null);
  function onXref(e: Event) {
    if (view === "bible") return; // l'onglet Bible s'en charge
    xrefFocus = (e as CustomEvent<XrefTarget>).detail;
    selectedId = null;
    setView("bible");
  }
  // Fiches mises à jour ou créées par un plan appliqué (bible + fiches).
  function onCodexChanged(e: Event) {
    if (!codex) return;
    const changed = (e as CustomEvent<CodexEntry[]>).detail;
    const known = new Set(codex.entries.map((x) => x.id));
    codex.entries = [...codex.entries.map((x) => changed.find((c) => c.id === x.id) ?? x), ...changed.filter((c) => !known.has(c.id))];
  }
  $effect(() => {
    window.addEventListener(CODEX_CHANGED, onCodexChanged);
    return () => window.removeEventListener(CODEX_CHANGED, onCodexChanged);
  });
  $effect(() => {
    window.addEventListener(XREF_EVENT, onXref);
    return () => window.removeEventListener(XREF_EVENT, onXref);
  });

  // ── Filtres ──
  let kindFilter = $state<CodexKind | "all" | "draft">("all");
  let query = $state("");
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

  const entries = $derived(codex?.entries ?? []);
  const drafts = $derived(entries.filter((e) => e.status === "draft"));
  const counts = $derived.by(() => {
    const m = new Map<string, number>();
    for (const e of entries) m.set(e.kind, (m.get(e.kind) ?? 0) + 1);
    return m;
  });
  const visible = $derived(
    entries
      .filter((e) =>
        kindFilter === "all" ? true : kindFilter === "draft" ? e.status === "draft" : e.kind === kindFilter,
      )
      .filter((e) => {
        const q = norm(query.trim());
        return !q || norm(e.name).includes(q) || e.aliases.some((a) => norm(a).includes(q)) || norm(e.summary).includes(q);
      }),
  );
  const avgCompleteness = $derived(
    entries.length ? Math.round((entries.reduce((s, e) => s + e.completeness, 0) / entries.length) * 100) : 0,
  );

  // ── Sélection ──
  let selectedId = $state<string | null>(null);

  // ── Sélection multiple et fusion ──
  let picked = $state<string[]>([]);
  let merging = $state<CodexEntry[] | null>(null);
  const dupes = $derived(findDupes(entries));
  function togglePick(eid: string) {
    picked = picked.includes(eid) ? picked.filter((p) => p !== eid) : [...picked, eid];
  }
  function onMerged(entry: CodexEntry, removed: string[]) {
    merging = null;
    picked = [];
    // Liens réécrits côté serveur : on relit le codex plutôt que de les recalculer.
    void load().then(() => (selectedId = entry.id));
    if (codex) codex.entries = codex.entries.filter((e) => !removed.includes(e.id)).map((e) => (e.id === entry.id ? entry : e));
  }
  async function reviewPicked(accept: boolean) {
    const ids = picked.filter((p) => drafts.some((d) => d.id === p));
    if (ids.length) await review(accept ? ids : [], accept ? [] : ids);
    picked = [];
  }
  const selected = $derived(entries.find((e) => e.id === selectedId) ?? null);

  function replaceEntry(entry: CodexEntry) {
    if (!codex) return;
    codex.entries = codex.entries.map((e) => (e.id === entry.id ? entry : e));
  }
  function removeEntry(entryId: string) {
    if (!codex) return;
    codex.entries = codex.entries.filter((e) => e.id !== entryId);
    codex.links = codex.links.filter((l) => l.from_id !== entryId && l.to_id !== entryId);
    selectedId = null;
  }
  function setLinks(links: CodexLink[]) {
    if (codex) codex.links = links;
  }

  // ── Création rapide ──
  let newKind = $state<CodexKind>("character");
  let newName = $state("");
  let actionError = $state<string | null>(null);

  async function quickAdd(e: SubmitEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name || !codex) return;
    try {
      const entry = await createEntry(id, { kind: newKind, name });
      codex.entries = [...codex.entries, entry];
      newName = "";
      selectedId = entry.id;
    } catch (err) {
      actionError = err instanceof ApiError ? err.message : "Création impossible.";
    }
  }

  // ── Extraction et validation ──
  let extracting = $state(false);
  let extractNote = $state<string | null>(null);

  async function runExtract() {
    if (!codex) return;
    extracting = true;
    actionError = null;
    extractNote = null;
    try {
      const res = await extractCodex(id);
      codex.entries = [...codex.entries, ...res.entries];
      codex.links = [...codex.links, ...res.links];
      extractNote =
        res.created === 0
          ? "Rien de nouveau : tout ce que la bible nomme est déjà au codex."
          : `${res.created} entrée${res.created > 1 ? "s" : ""} proposée${res.created > 1 ? "s" : ""}${res.skipped ? ` · ${res.skipped} déjà connue${res.skipped > 1 ? "s" : ""}` : ""}.`;
      if (res.created) {
        kindFilter = "draft";
        setView("cards");
      }
    } catch (err) {
      actionError = err instanceof ApiError ? err.message : "L'extraction a échoué.";
    } finally {
      extracting = false;
    }
  }

  let confirmRejectAll = $state(false);

  async function review(accept: string[] | "all", reject: string[] | "all") {
    if (!codex) return;
    try {
      await reviewDrafts(id, accept, reject);
      const draftIds = new Set(drafts.map((d) => d.id));
      const acc = new Set(accept === "all" ? draftIds : accept);
      const rej = new Set(reject === "all" ? draftIds : reject);
      codex.entries = codex.entries
        .filter((e) => !rej.has(e.id))
        .map((e) => (acc.has(e.id) ? { ...e, status: "canon" as const } : e));
      codex.links = codex.links.filter((l) => !rej.has(l.from_id) && !rej.has(l.to_id));
      if (selectedId && rej.has(selectedId)) selectedId = null;
      confirmRejectAll = false;
      if (kindFilter === "draft" && !codex.entries.some((e) => e.status === "draft")) kindFilter = "all";
    } catch (err) {
      actionError = err instanceof ApiError ? err.message : "Validation impossible.";
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="codex" onclick={onXrefClick}>
  <header class="head">
    <a class="back" href="#/bibliotheque"><Icon name="arrow" size={16} /> Bibliothèque</a>
    <Eyebrow text="Atelier · Codex" />
    <h1>{title || "…"}</h1>
    {#if codex && entries.length}
      <p class="stats">
        <span><strong>{entries.length}</strong> entrée{entries.length > 1 ? "s" : ""}</span>
        <span><strong>{codex.links.length}</strong> lien{codex.links.length > 1 ? "s" : ""}</span>
        <span>fiches remplies à <strong>{avgCompleteness} %</strong></span>
      </p>
    {/if}
    <div class="head-actions">
      <Button variant="secondary" onclick={() => (writingOpen = {})}><Icon name="feather" size={16} /> Session d'écriture</Button>
      <Button variant="secondary" onclick={() => setView("bible")}>Sections et analyse</Button>
      {#if reorg?.backup_at && !reorg.needed}
        <Button variant="secondary" onclick={() => (reorgOpen = true)}><Icon name="library" size={16} /> Organisation de la bible</Button>
      {/if}
      <Button variant="secondary" href={`#/univers/${id}/jouer`}><Icon name="play" size={16} /> Jouer</Button>
      <Button loading={extracting} onclick={runExtract} disabled={extracting || !codex}>
        <Icon name="wand" size={18} /> {extracting ? "Lecture de la bible…" : "Extraire de la bible"}
      </Button>
    </div>
  </header>

  {#if loadError}
    <p class="error">{loadError}</p>
  {:else if !codex}
    <div class="grid">
      {#each [0, 1, 2, 3, 4, 5] as i (i)}<div class="skeleton" aria-hidden="true"></div>{/each}
    </div>
  {:else}
    {#if extracting}
      <div class="band working" in:fade>
        <span class="pulse" aria-hidden="true"></span>
        <p>L'IA lit vos sections et repère lieux, personnages, factions, objets, quêtes… Cela prend de quelques secondes à une minute.</p>
      </div>
    {/if}

    {#if reorg?.needed && !extracting}
      <div class="band reorg" in:fly={{ y: -8, duration: 300 }}>
        <div>
          <p class="band-title">Votre bible garde son organisation d'avant</p>
          <p class="band-text">Ses sections ne correspondent pas à l'atelier, et une partie du texte échappe aux dossiers. Rangez-la en une fois, sans réécrire un mot, et c'est réversible.</p>
        </div>
        <div class="band-actions">
          <Button size="sm" onclick={() => (reorgOpen = true)}><Icon name="library" size={16} /> Réorganiser la bible</Button>
        </div>
      </div>
    {/if}

    {#if drafts.length && !extracting}
      <div class="band" in:fly={{ y: -8, duration: 300 }}>
        <div>
          <p class="band-title">{drafts.length} entrée{drafts.length > 1 ? "s" : ""} à valider</p>
          <p class="band-text">{extractNote ?? "Proposées par l'extraction. Ouvrez-les pour corriger, ou tranchez en lot."}</p>
        </div>
        <div class="band-actions">
          {#if confirmRejectAll}
            <span class="band-confirm">Écarter les {drafts.length} ?</span>
            <Button size="sm" variant="ghost" onclick={() => (confirmRejectAll = false)}>Non</Button>
            <Button size="sm" variant="danger" onclick={() => review([], "all")}>Écarter</Button>
          {:else}
            <Button size="sm" variant="ghost" onclick={() => { kindFilter = "draft"; setView("cards"); }}>Voir</Button>
            <Button size="sm" variant="ghost" onclick={() => (confirmRejectAll = true)}>Tout écarter</Button>
            <Button size="sm" onclick={() => review("all", [])}><Icon name="check" size={16} /> Tout valider</Button>
          {/if}
        </div>
      </div>
    {:else if extractNote && !extracting}
      <p class="note" in:fade>{extractNote}</p>
    {/if}

    {#if actionError}<p class="error" role="alert">{actionError}</p>{/if}

    {#if entries.length === 0 && !extracting}
      <section class="empty" in:fade>
        <div class="empty-glyphs" aria-hidden="true">
          {#each Object.values(KIND_LOOK) as look, i (i)}
            <span style="--tint: {look.tint}; --i: {i}"><Icon name={look.icon} size={22} /></span>
          {/each}
        </div>
        <h2>Le codex de cet univers est vide.</h2>
        <p>
          Le codex range votre monde en fiches : lieux, personnages, factions, objets, quêtes, concepts et règles,
          reliés entre eux. C'est ce qui donnera au jeu ses cartes, ses portraits et son journal.
        </p>
        <div class="empty-actions">
          <Button size="lg" onclick={runExtract}><Icon name="wand" size={18} /> Extraire de la bible</Button>
          <span class="or">ou créez une première fiche ci-dessous</span>
        </div>
      </section>
    {/if}

    <div class="views" role="tablist" aria-label="Volet de l'atelier">
      <button role="tab" aria-selected={view === "overview"} class:on={view === "overview"} onclick={() => setView("overview")}>
        <Icon name="feather" size={16} /> Vue d'ensemble
      </button>
      <button role="tab" aria-selected={view === "bible"} class:on={view === "bible"} onclick={() => setView("bible")}>
        <Icon name="edit" size={16} /> Bible
      </button>
      <button role="tab" aria-selected={view === "cards"} class:on={view === "cards"} onclick={() => setView("cards")}>
        <Icon name="library" size={16} /> Fiches
      </button>
      <button role="tab" aria-selected={view === "timeline"} class:on={view === "timeline"} onclick={() => setView("timeline")}>
        <Icon name="flag" size={16} /> Frise
      </button>
      <button role="tab" aria-selected={view === "plots"} class:on={view === "plots"} onclick={() => setView("plots")}>
        <Icon name="quest" size={16} /> Trames
      </button>
      <button role="tab" aria-selected={view === "map"} class:on={view === "map"} onclick={() => setView("map")}>
        <Icon name="map" size={16} /> Carte
        {#if !codex.map}<span class="new">nouveau</span>{/if}
      </button>
      <button role="tab" aria-selected={view === "gallery"} class:on={view === "gallery"} onclick={() => setView("gallery")}>
        <Icon name="image" size={16} /> Galerie
      </button>
      <button role="tab" aria-selected={view === "inbox"} class:on={view === "inbox"} onclick={() => setView("inbox")}>
        <Icon name="flag" size={16} /> À faire
        {#if proposals.length + drafts.length}<span class="new">{proposals.length + drafts.length}</span>{/if}
      </button>
    </div>

    {#if view === "overview"}
      {#key overviewKey}
        <Overview
          bibleId={id}
          {title}
          {entries}
          kinds={codex.kinds}
          map={codex.map}
          {boards}
          theme={codex.theme}
          pending={proposals.length + drafts.length}
          onselect={(eid) => (selectedId = eid)}
          onview={setView}
          onwrite={(o) => (writingOpen = o ?? {})}
        />
      {/key}
    {:else if view === "bible"}
      <Bible
        bibleId={id}
        {entries}
        onselect={(eid) => (selectedId = eid)}
        focus={xrefFocus}
        onchanged={() => getReorgStatus(id).then((r) => (reorg = r), () => {})}
      />
    {:else if view === "timeline"}
      <TimelineView bibleId={id} {entries} onselect={(eid) => (selectedId = eid)} />
    {:else if view === "plots"}
      <Plots
        bibleId={id}
        {entries}
        onsaved={replaceEntry}
        onselect={(eid) => (selectedId = eid)}
        ondossier={(eid) => (dossierId = eid)}
        onwrite={(text) => (writingOpen = { text })}
      />
    {:else if view === "inbox"}
      <Inbox
        bibleId={id}
        {proposals}
        {entries}
        kinds={codex.kinds}
        hasMap={!!codex.map}
        onproposals={(p) => (proposals = p)}
        onsaved={replaceEntry}
        onreview={review}
        onopen={openEntry}
      />
    {:else if view === "gallery"}
      <References
        bibleId={id}
        {boards}
        {entries}
        theme={codex.theme}
        artStyle={codex.art_style}
        onboards={(b) => (boards = b)}
        ontheme={(t) => codex && (codex.theme = t)}
        onstyle={(st) => codex && (codex.art_style = st)}
        onsaved={replaceEntry}
        onselect={(eid) => (selectedId = eid)}
      />
    {:else if view === "map"}
      <MapEditor
        bibleId={id}
        map={codex.map}
        {entries}
        links={codex.links}
        onmap={(m) => codex && (codex.map = m)}
        onsaved={replaceEntry}
        onselect={(eid) => (selectedId = eid)}
      />
    {:else}
    <div class="toolbar">
      <div class="filters" role="tablist" aria-label="Filtrer par type">
        <button role="tab" aria-selected={kindFilter === "all"} class:on={kindFilter === "all"} onclick={() => (kindFilter = "all")}>
          Tout <span class="count">{entries.length}</span>
        </button>
        {#if drafts.length}
          <button role="tab" aria-selected={kindFilter === "draft"} class:on={kindFilter === "draft"} class="draft-tab" onclick={() => (kindFilter = "draft")}>
            Brouillons <span class="count">{drafts.length}</span>
          </button>
        {/if}
        {#each codex.kinds as k (k.kind)}
          <button
            role="tab"
            aria-selected={kindFilter === k.kind}
            class:on={kindFilter === k.kind}
            style="--tint: {KIND_LOOK[k.kind].tint}"
            onclick={() => (kindFilter = k.kind)}
          >
            <Icon name={KIND_LOOK[k.kind].icon} size={15} /> {k.plural}
            {#if counts.get(k.kind)}<span class="count">{counts.get(k.kind)}</span>{/if}
          </button>
        {/each}
      </div>
      <label class="search">
        <Icon name="search" size={17} />
        <span class="visually-hidden">Rechercher</span>
        <input type="search" placeholder="Chercher un nom…" bind:value={query} />
      </label>
    </div>

    <form class="quick" onsubmit={quickAdd}>
      <select bind:value={newKind} aria-label="Type de la nouvelle fiche">
        {#each codex.kinds as k (k.kind)}<option value={k.kind}>{k.label}</option>{/each}
      </select>
      <input bind:value={newName} placeholder="Nom de la nouvelle fiche" maxlength={120} aria-label="Nom" />
      <Button type="submit" variant="secondary" disabled={!newName.trim()}><Icon name="plus" size={17} /> Créer</Button>
    </form>

    {#if dupes.length}
      <div class="dupes" in:fade>
        <span class="dupes-title"><Icon name="link" size={15} /> Doublons possibles</span>
        {#each dupes as group (group.map((g) => g.id).join())}
          <button class="dupe" onclick={() => (merging = group)} title="Fusionner ces fiches">
            {group.map((g) => g.name).join(" · ")}
          </button>
        {/each}
      </div>
    {/if}

    {#if entries.length && visible.length === 0}
      <p class="none">Aucune fiche ne correspond.</p>
    {/if}

    <ul class="grid">
      {#each visible as entry, i (entry.id)}
        {@const look = KIND_LOOK[entry.kind]}
        <li
          class="card"
          class:draft={entry.status === "draft"}
          class:selected={entry.id === selectedId}
          class:picked={picked.includes(entry.id)}
          style="--tint: {look.tint}"
          animate:flip={{ duration: 320 }}
          in:fly={{ y: 12, duration: 360, delay: Math.min(i, 12) * 30 }}
          out:fade={{ duration: 150 }}
        >
          <button
            class="open"
            onclick={(ev) => (ev.shiftKey || ev.ctrlKey || ev.metaKey || picked.length ? togglePick(entry.id) : (selectedId = entry.id))}
            aria-label="Ouvrir {entry.name}"
          ></button>
          <label class="pick" class:shown={picked.length > 0} title="Sélectionner pour fusionner">
            <input type="checkbox" checked={picked.includes(entry.id)} onchange={() => togglePick(entry.id)} />
            <span class="visually-hidden">Sélectionner {entry.name}</span>
          </label>
          <div class="thumb">
            {#if entry.image_url}
              <img src={entry.image_url} alt="" loading="lazy" />
            {:else}
              <Icon name={look.icon} size={24} />
            {/if}
          </div>
          <div class="text">
            <p class="kind-label">{codex.kinds.find((k) => k.kind === entry.kind)?.label}{#if entry.status === "draft"} · <span class="draft-label">brouillon</span>{/if}</p>
            <h3>{entry.name}</h3>
            <p class="summary">{entry.summary || "Pas encore de résumé."}</p>
            <div class="meter" title="Fiche remplie à {Math.round(entry.completeness * 100)} %">
              <span style="width: {entry.completeness * 100}%"></span>
            </div>
          </div>
          {#if entry.status === "draft"}
            <div class="quick-review">
              <button onclick={() => review([entry.id], [])} aria-label="Valider {entry.name}" title="Valider"><Icon name="check" size={16} /></button>
              <button onclick={() => review([], [entry.id])} aria-label="Écarter {entry.name}" title="Écarter"><Icon name="close" size={16} /></button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    {/if}
  {/if}
</div>

{#if picked.length && codex}
  {@const pickedEntries = entries.filter((e) => picked.includes(e.id))}
  {@const pickedDrafts = pickedEntries.filter((e) => e.status === "draft").length}
  <div class="pickbar" role="toolbar" aria-label="Fiches sélectionnées" transition:fly={{ y: 24, duration: 220 }}>
    <span class="pick-count">{picked.length} fiche{picked.length > 1 ? "s" : ""}</span>
    <Button size="sm" disabled={picked.length < 2 || picked.length > 10} onclick={() => (merging = pickedEntries)}>
      <Icon name="link" size={15} /> Fusionner
    </Button>
    {#if pickedDrafts}
      <Button size="sm" variant="ghost" onclick={() => reviewPicked(true)}><Icon name="check" size={15} /> Valider</Button>
      <Button size="sm" variant="ghost" onclick={() => reviewPicked(false)}>Écarter</Button>
    {/if}
    <button class="pick-clear" onclick={() => (picked = [])} aria-label="Tout désélectionner"><Icon name="close" size={16} /></button>
  </div>
{/if}

{#if merging && codex}
  <MergeModal bibleId={id} entries={merging} kinds={codex.kinds} onclose={() => (merging = null)} ondone={onMerged} />
{/if}

{#if selected && codex}
  <EntrySheet
    bibleId={id}
    entry={selected}
    kinds={codex.kinds}
    {entries}
    links={codex.links}
    references={boards.flatMap((b) => b.images.filter((i) => i.entry_ids.includes(selected.id)))}
    onsaved={replaceEntry}
    ondeleted={removeEntry}
    onlinks={setLinks}
    {focusField}
    ondossier={() => {
      dossierId = selected.id;
      selectedId = null;
    }}
    onselect={(eid) => (selectedId = eid)}
    onclose={() => {
      selectedId = null;
      focusField = null;
    }}
  />
{/if}

{#if dossierEntry && codex}
  {#key dossierKey}
    <Dossier
      bibleId={id}
      entry={dossierEntry}
      kinds={codex.kinds}
      onclose={() => (dossierId = null)}
      oncard={() => {
        selectedId = dossierId;
        dossierId = null;
      }}
      onwrite={(text) => (writingOpen = { text })}
    />
  {/key}
{/if}

{#if reorgOpen}
  <Reorganize
    bibleId={id}
    backupAt={reorg?.backup_at ?? null}
    onclose={() => (reorgOpen = false)}
    ondone={() => {
      void load();
      overviewKey++;
      dossierKey++;
    }}
  />
{/if}

{#if writingOpen}
  <WritingModal
    bibleId={id}
    initialThread={writingOpen.thread ?? null}
    initialText={writingOpen.text ?? ""}
    onclose={() => {
      writingOpen = null;
      overviewKey++;
      dossierKey++;
    }}
  />
{/if}

<style>
  .codex :global(a.xref) {
    color: var(--lf-accent);
    text-decoration: underline;
    text-decoration-style: dotted;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .views {
    display: inline-flex;
    gap: 4px;
    padding: 4px;
    margin-top: var(--lf-space-4);
    border: 1px solid var(--lf-border);
    border-radius: 999px;
    background: var(--lf-surface);
  }
  .views button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 14px;
    border: 0;
    border-radius: 999px;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .views button.on {
    color: var(--lf-text);
    background: var(--lf-bg);
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.25);
  }
  .views .new {
    padding: 0 6px;
    border-radius: 999px;
    font-size: var(--lf-text-xs);
    color: var(--lf-bg);
    background: var(--lf-accent, #c9a45c);
  }
  .codex {
    min-width: 0;
    max-width: 1200px;
    margin: 0 auto;
    padding: var(--lf-space-8) var(--lf-space-8) var(--lf-space-16);
  }
  .head {
    display: grid;
    gap: var(--lf-space-2);
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    margin-bottom: var(--lf-space-3);
    font-family: var(--lf-font-label);
    font-weight: 600;
    font-size: 1rem;
    color: var(--lf-text-dim);
    text-decoration: none;
  }
  .back :global(svg) {
    transform: scaleX(-1);
  }
  .back:hover {
    color: var(--lf-accent);
  }
  h1 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-3xl);
    line-height: 1;
    text-transform: uppercase;
    overflow-wrap: anywhere;
  }
  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-5);
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .stats strong {
    font-family: var(--lf-font-label);
    font-size: 1.15rem;
    color: var(--lf-text);
  }
  .head-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-4);
  }

  .band {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-4);
    margin-top: var(--lf-space-8);
    padding: var(--lf-space-5) var(--lf-space-6);
    background: var(--lf-ink);
    color: var(--lf-on-ink);
    border-radius: var(--lf-radius-lg);
    border-left: 4px solid var(--lf-accent);
  }
  .band.working {
    justify-content: flex-start;
    border-left-color: var(--lf-live);
  }
  .band-title {
    font-family: var(--lf-font-display);
    font-size: 1.6rem;
    line-height: 1.1;
  }
  .band-text,
  .band.working p {
    font-size: var(--lf-text-sm);
    color: var(--lf-on-ink-dim);
  }
  .band-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-2);
  }
  .band-actions :global(.ghost) {
    color: var(--lf-on-ink);
  }
  .band-actions :global(.ghost:hover) {
    background: var(--lf-ink-raised);
  }
  .band-confirm {
    font-size: var(--lf-text-sm);
    color: #e7a58f;
  }
  .pulse {
    width: 12px;
    height: 12px;
    flex: none;
    border-radius: 50%;
    background: #7fc4bd;
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      transform: scale(1.6);
      opacity: 0.4;
    }
  }
  .note {
    margin-top: var(--lf-space-6);
    color: var(--lf-text-dim);
  }

  .empty {
    display: grid;
    justify-items: start;
    gap: var(--lf-space-4);
    margin-top: var(--lf-space-8);
    padding: var(--lf-space-10);
    background: var(--lf-ink);
    color: var(--lf-on-ink);
    border-radius: var(--lf-radius-xl);
  }
  .empty-glyphs {
    display: flex;
    gap: var(--lf-space-2);
  }
  .empty-glyphs span {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--lf-radius-md);
    background: color-mix(in oklab, var(--tint), var(--lf-ink) 55%);
    color: color-mix(in oklab, var(--tint), white 55%);
    animation: lf-rise 500ms var(--lf-ease-out) both;
    animation-delay: calc(var(--i) * 60ms);
  }
  .empty h2 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-2xl);
    text-transform: uppercase;
    line-height: 1;
  }
  .empty p {
    max-width: 44rem;
    font-family: var(--lf-font-story);
    font-size: 1.1rem;
    color: var(--lf-on-ink-dim);
  }
  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-4);
    margin-top: var(--lf-space-2);
  }
  .or {
    font-size: var(--lf-text-sm);
    color: var(--lf-on-ink-dim);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-4);
    margin-top: var(--lf-space-10);
    padding-bottom: var(--lf-space-3);
    border-bottom: 1px solid var(--lf-border);
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-1);
  }
  .filters button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 2.1rem;
    padding: 0 var(--lf-space-3);
    border: 0;
    border-radius: var(--lf-radius-sm);
    background: none;
    font-family: var(--lf-font-label);
    font-weight: 600;
    font-size: 1.02rem;
    color: var(--lf-text-dim);
    cursor: pointer;
    transition: background var(--lf-dur-fast) var(--lf-ease);
  }
  .filters button :global(svg) {
    color: var(--tint, currentColor);
  }
  .filters button:hover {
    background: var(--lf-surface-sunken);
    color: var(--lf-text);
  }
  .filters button.on {
    background: var(--lf-ink);
    color: var(--lf-on-ink);
  }
  .filters button.on :global(svg) {
    color: color-mix(in oklab, var(--tint, white), white 40%);
  }
  .draft-tab {
    color: var(--lf-accent) !important;
  }
  .draft-tab.on {
    color: var(--lf-on-ink) !important;
    background: var(--lf-accent) !important;
  }
  .count {
    font-family: var(--lf-font-mono);
    font-size: 0.72rem;
    opacity: 0.7;
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    height: 2.4rem;
    padding: 0 var(--lf-space-3);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    color: var(--lf-text-faint);
  }
  .search:focus-within {
    border-color: var(--lf-accent);
  }
  .search input {
    width: 13rem;
    border: 0;
    background: none;
    outline: none;
    font-size: 16px;
    color: var(--lf-text);
  }

  .quick {
    display: grid;
    grid-template-columns: auto minmax(0, 22rem) auto;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-4);
  }
  .quick select,
  .quick input {
    min-width: 0;
    height: 2.5rem;
    padding: 0 var(--lf-space-3);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    font-size: 0.95rem;
  }
  .quick input:focus,
  .quick select:focus {
    outline: none;
    border-color: var(--lf-accent);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: var(--lf-space-3);
    margin-top: var(--lf-space-5);
    padding: 0;
    list-style: none;
  }
  .card {
    position: relative;
    display: grid;
    grid-template-columns: 64px 1fr;
    gap: var(--lf-space-4);
    padding: var(--lf-space-3);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    transition:
      transform var(--lf-dur) var(--lf-ease-out),
      box-shadow var(--lf-dur) var(--lf-ease-out),
      border-color var(--lf-dur-fast) var(--lf-ease);
  }
  .card:hover {
    transform: translateY(-2px);
    box-shadow: var(--lf-shadow);
  }
  .card.selected {
    border-color: var(--tint);
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--tint), transparent 70%);
  }
  .card.draft {
    border-style: dashed;
    border-color: color-mix(in oklab, var(--lf-accent), transparent 40%);
    background: color-mix(in oklab, var(--lf-surface-raised), var(--lf-accent) 4%);
  }
  .open {
    position: absolute;
    inset: 0;
    z-index: 1;
    border: 0;
    border-radius: inherit;
    background: none;
    cursor: pointer;
  }
  .open:focus-visible {
    outline: 2px solid var(--lf-accent);
    outline-offset: 2px;
  }
  .thumb {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    overflow: hidden;
    border-radius: var(--lf-radius-md);
    background: color-mix(in oklab, var(--tint), var(--lf-ink) 62%);
    color: color-mix(in oklab, var(--tint), white 55%);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .text {
    min-width: 0;
  }
  .kind-label {
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 0.82rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--tint);
  }
  .draft-label {
    color: var(--lf-accent);
  }
  h3 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: 1.4rem;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  .summary {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin-top: 2px;
    font-family: var(--lf-font-story);
    font-size: 0.98rem;
    line-height: 1.35;
    color: var(--lf-text-dim);
  }
  .meter {
    height: 3px;
    margin-top: var(--lf-space-2);
    border-radius: 2px;
    background: var(--lf-border);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--tint);
    transition: width var(--lf-dur-slow) var(--lf-ease-out);
  }
  .pick {
    position: absolute;
    z-index: 2;
    top: var(--lf-space-2);
    left: var(--lf-space-2);
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 7px;
    background: var(--lf-surface);
    box-shadow: 0 0 0 1px var(--lf-border);
    opacity: 0;
    transition: opacity 0.15s;
    cursor: pointer;
  }
  .card:hover .pick,
  .pick:focus-within,
  .pick.shown {
    opacity: 1;
  }
  .pick input {
    margin: 0;
    accent-color: var(--lf-accent);
    cursor: pointer;
  }
  .card.picked {
    outline: 2px solid var(--lf-accent);
    outline-offset: 2px;
  }
  .dupes {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 0 0 var(--lf-space-3);
    padding: 10px 14px;
    border: 1px dashed var(--lf-border);
    border-radius: var(--lf-radius-lg);
  }
  .dupes-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-right: 4px;
    font-size: var(--lf-text-sm);
    font-weight: 700;
  }
  .dupe {
    padding: 5px 12px;
    border: 1px solid var(--lf-border);
    border-radius: 999px;
    background: var(--lf-surface);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .dupe:hover {
    border-color: var(--lf-accent);
    color: var(--lf-accent);
  }
  .pickbar {
    position: fixed;
    z-index: 20;
    bottom: var(--lf-space-4);
    left: 50%;
    translate: -50% 0;
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    padding: 8px 10px 8px 18px;
    border-radius: 999px;
    background: var(--lf-ink, #1d1a16);
    color: #f5efe6;
    box-shadow: var(--lf-shadow-lg);
  }
  .pick-count {
    margin-right: 6px;
    font-weight: 700;
    font-size: var(--lf-text-sm);
  }
  .pickbar :global(.btn.ghost),
  .pickbar :global(button.ghost) {
    color: #f5efe6;
  }
  .pick-clear {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 0;
    border-radius: 50%;
    background: none;
    color: inherit;
    cursor: pointer;
  }
  .pick-clear:hover {
    background: rgb(255 255 255 / 0.12);
  }
  .quick-review {
    position: absolute;
    z-index: 2;
    top: var(--lf-space-2);
    right: var(--lf-space-2);
    display: flex;
    gap: 4px;
  }
  .quick-review button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface);
    color: var(--lf-text-dim);
    cursor: pointer;
  }
  .quick-review button:first-child:hover {
    border-color: var(--lf-live);
    color: var(--lf-live);
  }
  .quick-review button:last-child:hover {
    border-color: var(--lf-danger);
    color: var(--lf-danger);
  }

  .skeleton {
    height: 110px;
    border-radius: var(--lf-radius-lg);
    background: linear-gradient(100deg, var(--lf-surface-sunken) 30%, var(--lf-surface-raised) 50%, var(--lf-surface-sunken) 70%);
    background-size: 300% 100%;
    animation: shimmer 1.4s linear infinite;
  }
  @keyframes shimmer {
    to {
      background-position: -150% 0;
    }
  }
  .error {
    margin-top: var(--lf-space-4);
    color: var(--lf-danger);
  }
  .none {
    margin-top: var(--lf-space-6);
    color: var(--lf-text-dim);
  }

  @media (max-width: 700px) {
    .codex {
      padding: var(--lf-space-5) var(--lf-space-4) var(--lf-space-12);
    }
    .quick {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .quick :global(.btn) {
      grid-column: 1 / -1;
    }
    .search,
    .search input {
      width: 100%;
    }
    .filters {
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: none;
      width: 100%;
      /* La bande défile : elle ne doit pas imposer sa largeur à la page. */
      contain: inline-size;
    }
    .empty {
      padding: var(--lf-space-6);
    }
    .band {
      padding: var(--lf-space-4);
    }
    /* Téléphone : les actions de l'en-tête et les volets deviennent des
       bandes qui défilent au doigt, sans imposer leur largeur à la page. */
    .head h1 {
      font-size: clamp(2rem, 10vw, 2.75rem);
      overflow-wrap: anywhere;
    }
    .stats {
      flex-wrap: wrap;
      row-gap: 0;
    }
    .head-actions {
      flex-wrap: nowrap;
      overflow-x: auto;
      contain: inline-size;
      scrollbar-width: none;
      margin-inline: calc(-1 * var(--lf-space-4));
      padding: 2px var(--lf-space-4) 6px;
      scroll-padding-inline: var(--lf-space-4);
    }
    .head-actions :global(.btn) {
      flex: none;
    }
    .views {
      position: sticky;
      top: 0;
      z-index: 5;
      display: flex;
      overflow-x: auto;
      contain: inline-size;
      scrollbar-width: none;
      margin-inline: calc(-1 * var(--lf-space-4));
      padding: var(--lf-space-2) var(--lf-space-4);
      border: 0;
      border-bottom: 1px solid var(--lf-border);
      border-radius: 0;
      background: color-mix(in oklab, var(--lf-bg), transparent 6%);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
    }
    .views button {
      flex: none;
      min-height: 40px;
      white-space: nowrap;
    }
    .views::-webkit-scrollbar,
    .head-actions::-webkit-scrollbar {
      display: none;
    }
  }
</style>
