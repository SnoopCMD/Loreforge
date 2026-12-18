<script lang="ts">
  import { untrack } from "svelte";
  import {
    ApiError,
    createBookShare,
    cutChapter,
    editChapter,
    getBible,
    getBook,
    getBookShare,
    getBookTranscript,
    getSessionState,
    proposeChapters,
    publicBookUrl,
    revokeBookShare,
    saveChapterCuts,
    type Book,
    type BookEntry,
    type ChapterRecord,
  } from "../lib/api";
  import { openStream } from "../lib/play/stream";
  import { narrationHtml } from "../lib/play/text";
  import { bookMarkdown, chapterHtml, downloadText, fileSlug, shareLink } from "../lib/book";
  import Button from "../lib/ui/Button.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Thinking from "../lib/ui/Thinking.svelte";

  // Le livre d'une partie : ses chapitres romancés, écrits par le MJ depuis
  // les échanges d'origine. Un chapitre n'est pas un acte : on le découpe où
  // l'histoire le demande, pendant la partie ou après coup.
  let { id }: { id: string } = $props();
  const sessionId = untrack(() => id);

  let book = $state<Book | null>(null);
  let title = $state("");
  let finished = $state(false);
  let host = $state(true);
  let error = $state<string | null>(null);
  let selected = $state<number | "open">(0);
  let mode = $state<"read" | "cut">("read");

  // Saga : une suite numérote ses chapitres à la suite des tomes précédents.
  const saga = $derived(book?.saga ?? null);
  const off = $derived(saga?.chapter_offset ?? 0);

  const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

  async function load() {
    try {
      const [b, state] = await Promise.all([getBook(sessionId), getSessionState(sessionId)]);
      book = b;
      finished = state.status === "finished";
      host = (state.me?.role ?? "host") === "host";
      selected = b.chapters.length ? 0 : "open";
      getBible(state.bible_id)
        .then((bible) => (title = bible.title))
        .catch(() => {});
    } catch (err) {
      error = err instanceof ApiError && err.status === 404 ? "Cette partie n'existe pas." : message(err);
    }
  }
  void load();

  const chapters = $derived(book?.chapters ?? []);
  const current = $derived(typeof selected === "number" ? (chapters[selected] ?? null) : null);
  const openCount = $derived(book ? book.total - book.open_start : 0);

  // ── Partage et export ──
  let shareOpen = $state(false);
  let shareToken = $state<string | null | undefined>(undefined);
  let shareNote = $state<string | null>(null);
  let sharing = $state(false);
  const written = $derived(chapters.filter((c) => c.text_md).length);
  const bookTitle = $derived(title || "Le livre de la partie");

  async function toggleShare() {
    shareOpen = !shareOpen;
    shareNote = null;
    if (shareOpen && host && shareToken === undefined) {
      shareToken = await getBookShare(sessionId).catch(() => null);
    }
  }

  async function createLink() {
    sharing = true;
    try {
      shareToken = await createBookShare(sessionId);
      await sendLink();
    } catch (err) {
      shareNote = message(err);
    } finally {
      sharing = false;
    }
  }

  async function sendLink() {
    if (!shareToken) return;
    const result = await shareLink(publicBookUrl(shareToken), bookTitle);
    shareNote = result === "copied" ? "Lien copié." : result === "failed" ? "Copiez le lien ci-dessus." : null;
  }

  async function revokeLink() {
    sharing = true;
    try {
      await revokeBookShare(sessionId);
      shareToken = null;
      shareNote = "Lien révoqué : il ne mène plus nulle part.";
    } catch (err) {
      shareNote = message(err);
    } finally {
      sharing = false;
    }
  }

  function exportMarkdown() {
    downloadText(`${fileSlug(bookTitle)}.md`, bookMarkdown(bookTitle, chapters, null, off));
  }

  function pick(target: number | "open") {
    selected = target;
    editing = null;
    confirmRewrite = false;
    scrollTo({ top: 0, behavior: "smooth" });
  }

  // ── Écriture (flux) ──
  let writing = $state<number | null>(null);
  let live = $state("");

  async function write(index: number, force = false) {
    if (writing !== null) return;
    writing = index;
    live = "";
    error = null;
    confirmRewrite = false;
    try {
      await openStream(`/sessions/${sessionId}/book/chapters/${index}/write${force ? "?force=1" : ""}`, {}, {
        text: (d: { text: string }) => (live += d.text),
        done: (d: { chapter: ChapterRecord }) => {
          if (book) book.chapters = book.chapters.map((c) => (c.chapter_index === index ? d.chapter : c));
        },
        error: (e: { error?: string }) => (error = new ApiError(e.error ?? "chapter_failed", 500).message),
      });
    } catch (err) {
      // Déjà écrit (par un autre onglet) : la réponse est du JSON, pas un flux.
      if (err instanceof ApiError && err.code === "http_200") book = await getBook(sessionId);
      else error = message(err);
    } finally {
      // Fermer la page n'arrête pas l'écriture : au pire, on relit plus tard.
      if (book && !book.chapters[index]?.text_md) book = await getBook(sessionId).catch(() => book);
      writing = null;
      live = "";
    }
  }

  // ── Retouches ──
  let editing = $state<{ title: string; text: string } | null>(null);
  let confirmRewrite = $state(false);
  let saving = $state(false);

  async function saveEdit() {
    if (!current || !editing) return;
    saving = true;
    try {
      book = await editChapter(sessionId, current.chapter_index, {
        title: editing.title,
        ...(editing.text !== (current.text_md ?? "") ? { text_md: editing.text } : {}),
      });
      editing = null;
    } catch (err) {
      error = message(err);
    } finally {
      saving = false;
    }
  }

  // ── Partie ouverte ──
  let newTitle = $state("");
  let openEntries = $state<BookEntry[] | null>(null);
  let showOpen = $state(false);

  async function closeChapter() {
    saving = true;
    error = null;
    try {
      book = await cutChapter(sessionId, newTitle.trim() ? { title: newTitle.trim() } : {});
      newTitle = "";
      openEntries = null;
      showOpen = false;
      pick(book.chapters.length - 1);
    } catch (err) {
      error = message(err);
    } finally {
      saving = false;
    }
  }

  async function toggleOpen() {
    showOpen = !showOpen;
    if (showOpen && !openEntries && book) {
      openEntries = await getBookTranscript(sessionId, book.open_start).catch(() => []);
    }
  }

  // ── Découpage ──
  let entries = $state<BookEntry[] | null>(null);
  /** Fin de chapitre (indice exclusif) → titre. */
  let cuts = $state<Map<number, string>>(new Map());
  let proposing = $state(false);
  let expanded = $state<Set<number>>(new Set());

  async function startCut(propose = false) {
    if (!book) return;
    mode = "cut";
    error = null;
    cuts = new Map(book.chapters.map((c) => [c.turn_end, c.title]));
    if (!entries) {
      try {
        entries = await getBookTranscript(sessionId);
      } catch (err) {
        error = message(err);
      }
    }
    if (propose) await propose_();
  }

  async function propose_() {
    proposing = true;
    error = null;
    try {
      const plan = await proposeChapters(sessionId);
      const next = new Map([...cuts].filter(([end]) => end <= plan.from));
      for (const c of plan.chapters) next.set(c.turn_end, c.title);
      cuts = next;
      if (!plan.chapters.length) error = "Le MJ ne voit pas encore de chapitre à refermer dans la partie ouverte.";
    } catch (err) {
      error = message(err);
    } finally {
      proposing = false;
    }
  }

  function toggleCut(end: number) {
    const next = new Map(cuts);
    if (next.has(end)) next.delete(end);
    else next.set(end, "");
    cuts = next;
  }

  function renameCut(end: number, value: string) {
    const next = new Map(cuts);
    next.set(end, value);
    cuts = next;
  }

  const sortedCuts = $derived([...cuts.keys()].sort((a, b) => a - b));
  /** Numéro du chapitre qui se termine à `end`. */
  const cutNumber = (end: number) => sortedCuts.indexOf(end) + 1;
  /** Chapitres déjà écrits dont les bornes vont bouger : leur texte sera perdu. */
  const lostTexts = $derived.by(() => {
    if (!book || mode !== "cut") return 0;
    const kept = new Set<string>();
    let start = 0;
    for (const end of sortedCuts) {
      kept.add(`${start}-${end}`);
      start = end;
    }
    return book.chapters.filter((c) => c.text_md && !kept.has(`${c.turn_start}-${c.turn_end}`)).length;
  });

  async function saveCuts() {
    saving = true;
    error = null;
    try {
      book = await saveChapterCuts(
        sessionId,
        sortedCuts.map((end) => ({ turn_end: end, ...(cuts.get(end)?.trim() ? { title: cuts.get(end)!.trim() } : {}) })),
      );
      mode = "read";
      openEntries = null;
      selected = book.chapters.length ? 0 : "open";
    } catch (err) {
      error = message(err);
    } finally {
      saving = false;
    }
  }

  function toggleExpand(index: number) {
    const next = new Set(expanded);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    expanded = next;
  }
</script>

<div class="book">
  <header class="head">
    <div>
      <Eyebrow text={`${title ? `${title} · ` : ""}Le livre${(saga?.episode ?? 1) > 1 ? ` · Tome ${saga?.episode}` : ""}`} />
      <h1>Le livre de la partie</h1>
      {#if saga?.previous || saga?.next}
        <nav class="saga" aria-label="La saga">
          {#if saga.previous}<a class="link" href={`#/partie/${saga.previous.id}/livre`}>← Tome {saga.previous.episode}</a>{/if}
          {#if saga.next}<a class="link" href={`#/partie/${saga.next.id}/livre`}>Tome {saga.next.episode} →</a>{/if}
        </nav>
      {/if}
    </div>
    <div class="head-actions">
      {#if mode === "read"}
        {#if host && book && book.total > 0}
          <Button variant="ghost" onclick={() => startCut()}><Icon name="scissors" size={16} /> Découper</Button>
        {/if}
        {#if book && chapters.length}
          <Button variant="ghost" aria-expanded={shareOpen} onclick={toggleShare}><Icon name="share" size={16} /> Partager</Button>
        {/if}
        <Button variant="secondary" href={`#/partie/${sessionId}`}>{finished ? "Fin de partie" : "Reprendre la partie"}</Button>
      {/if}
    </div>
  </header>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if shareOpen && mode === "read"}
    <section class="share" aria-label="Partager le livre">
      {#if host}
        <div class="share-block">
          <h3>Lien de lecture</h3>
          <p class="dim">Toute personne qui a le lien lit les chapitres écrits, sans compte. Les échanges de jeu restent privés.</p>
          {#if shareToken === undefined}
            <Thinking text="…" />
          {:else if shareToken}
            <div class="share-row">
              <input readonly value={publicBookUrl(shareToken)} aria-label="Lien public du livre" onfocus={(e) => e.currentTarget.select()} />
              <Button onclick={sendLink}><Icon name="share" size={16} /> Partager</Button>
            </div>
            <button type="button" class="link danger" disabled={sharing} onclick={revokeLink}>Révoquer le lien</button>
          {:else}
            <Button loading={sharing} onclick={createLink}><Icon name="share" size={16} /> Créer un lien de lecture</Button>
          {/if}
        </div>
      {/if}
      <div class="share-block">
        <h3>Exporter</h3>
        <p class="dim">{written ? `${written} chapitre${written > 1 ? "s" : ""} écrit${written > 1 ? "s" : ""} sur ${chapters.length}.` : "Aucun chapitre écrit pour l'instant."}</p>
        <div class="row">
          <Button variant="secondary" disabled={!written} onclick={exportMarkdown}><Icon name="download" size={16} /> Texte (.md)</Button>
          <Button variant="secondary" disabled={!written} onclick={() => print()}><Icon name="book" size={16} /> Imprimer / PDF</Button>
        </div>
      </div>
      {#if shareNote}<p class="share-note" role="status">{shareNote}</p>{/if}
    </section>
  {/if}

  {#if !book && !error}
    <Thinking text="Ouverture du livre…" />
  {:else if book && mode === "read"}
    {#if book.total === 0}
      <p class="dim">La partie n'a pas encore commencé : le livre s'écrira au fil du jeu.</p>
    {:else}
      <div class="layout">
        <nav class="toc" aria-label="Chapitres">
          <ol>
            {#each chapters as c (c.chapter_index)}
              <li>
                <button type="button" class:on={selected === c.chapter_index} onclick={() => pick(c.chapter_index)}>
                  <span class="num">{off + c.chapter_index + 1}</span>
                  <span class="t">{c.title}</span>
                  {#if !c.text_md}<span class="todo" title="Pas encore écrit">·</span>{/if}
                </button>
              </li>
            {/each}
            {#if openCount > 0}
              <li>
                <button type="button" class="open" class:on={selected === "open"} onclick={() => pick("open")}>
                  <span class="num">…</span>
                  <span class="t">{finished ? "Fin de la partie" : "En cours"}</span>
                </button>
              </li>
            {/if}
          </ol>
        </nav>

        <article class="page">
          {#if current}
            <p class="label">Chapitre {off + current.chapter_index + 1}</p>
            {#if editing}
              <input class="title-input" bind:value={editing.title} aria-label="Titre du chapitre" maxlength="120" />
            {:else}
              <h2>{current.title}</h2>
            {/if}

            {#if writing === current.chapter_index}
              <div class="story">{@html chapterHtml(live)}</div>
              <Thinking text="Le MJ écrit le chapitre…" />
            {:else if editing}
              <textarea class="text-input" bind:value={editing.text} aria-label="Texte du chapitre" rows="20"></textarea>
              <div class="row">
                <Button variant="ghost" onclick={() => (editing = null)}>Annuler</Button>
                <Button loading={saving} onclick={saveEdit}>Enregistrer</Button>
              </div>
            {:else if current.text_md}
              <div class="story">{@html chapterHtml(current.text_md)}</div>
            {:else}
              <div class="blank">
                <p>Ce chapitre n'est pas encore écrit. Le MJ va le romancer à partir des échanges joués : la même histoire, en roman.</p>
                {#if host}
                  <Button disabled={writing !== null} onclick={() => write(current.chapter_index)}>
                    <Icon name="feather" size={16} /> Écrire ce chapitre
                  </Button>
                {/if}
              </div>
            {/if}

            {#if !editing && writing !== current.chapter_index}
              <div class="tools">
                {#if host}
                  <button type="button" class="link" onclick={() => (editing = { title: current.title, text: current.text_md ?? "" })}>
                    <Icon name="edit" size={14} /> Modifier
                  </button>
                  {#if current.text_md}
                    {#if confirmRewrite}
                      <span>Réécrire tout le chapitre ?</span>
                      <button type="button" class="link" onclick={() => (confirmRewrite = false)}>Non</button>
                      <button type="button" class="link" disabled={writing !== null} onclick={() => write(current.chapter_index, true)}>Oui, réécrire</button>
                    {:else}
                      <button type="button" class="link" disabled={writing !== null} onclick={() => (confirmRewrite = true)}>
                        <Icon name="feather" size={14} /> Réécrire
                      </button>
                    {/if}
                  {/if}
                {/if}
                <span class="spacer"></span>
                {#if current.chapter_index > 0}
                  <button type="button" class="link" onclick={() => pick(current.chapter_index - 1)}>← Précédent</button>
                {/if}
                {#if current.chapter_index < chapters.length - 1}
                  <button type="button" class="link" onclick={() => pick(current.chapter_index + 1)}>Suivant →</button>
                {:else if openCount > 0}
                  <button type="button" class="link" onclick={() => pick("open")}>La suite →</button>
                {/if}
              </div>
            {/if}
          {:else}
            <p class="label">{finished ? "Fin de la partie" : "En cours"}</p>
            <h2>Pas encore dans un chapitre</h2>
            <p class="dim">{openCount} message{openCount > 1 ? "s" : ""} joué{openCount > 1 ? "s" : ""} depuis {chapters.length ? "le dernier chapitre" : "le début de la partie"}.</p>

            {#if host}
              {#if !chapters.length && openCount > 8}
                <div class="hint">
                  <p>Cette partie a commencé avant le livre. Le MJ peut relire tout ce qui s'est joué et proposer des chapitres — vous ajustez ensuite les coupures et les titres.</p>
                  <Button onclick={() => startCut(true)}><Icon name="sparkle" size={16} /> Le MJ propose un découpage</Button>
                </div>
              {/if}
              <form class="close" onsubmit={(e) => { e.preventDefault(); void closeChapter(); }}>
                <label for="new-title">Clore un chapitre avec tout ce qui précède</label>
                <div class="close-row">
                  <input id="new-title" bind:value={newTitle} placeholder={`Chapitre ${off + chapters.length + 1}`} maxlength="120" />
                  <Button type="submit" loading={saving}>Clore le chapitre</Button>
                </div>
              </form>
            {/if}

            <button type="button" class="link" onclick={toggleOpen}>
              {showOpen ? "Masquer les échanges" : "Relire les échanges"}
            </button>
            {#if showOpen}
              {#if openEntries === null}
                <Thinking text="Chargement…" />
              {:else}
                <ol class="transcript">
                  {#each openEntries as e (e.index)}
                    <li class={e.role}><div class="t-text">{@html narrationHtml(e.text)}</div></li>
                  {/each}
                </ol>
              {/if}
            {/if}
          {/if}
        </article>
      </div>
    {/if}
  {:else if book && mode === "cut"}
    <div class="cut-bar">
      <p>
        Touchez <Icon name="scissors" size={14} /> entre deux échanges pour y finir un chapitre.
        {#if lostTexts}<strong>{lostTexts} chapitre{lostTexts > 1 ? "s" : ""} déjà écrit{lostTexts > 1 ? "s" : ""} change{lostTexts > 1 ? "nt" : ""} de bornes : {lostTexts > 1 ? "leurs textes seront" : "son texte sera"} à réécrire.</strong>{/if}
      </p>
      <div class="row">
        <Button variant="secondary" loading={proposing} onclick={propose_}><Icon name="sparkle" size={16} /> Le MJ propose</Button>
        <Button variant="ghost" onclick={() => (mode = "read")}>Annuler</Button>
        <Button loading={saving} onclick={saveCuts}>Enregistrer</Button>
      </div>
    </div>
    {#if proposing}<Thinking text="Le MJ relit toute la partie…" />{/if}
    {#if entries === null}
      <Thinking text="Chargement des échanges…" />
    {:else}
      <ol class="transcript cutting">
        {#each entries as e (e.index)}
          <li class={e.role}>
            <button type="button" class="t-text" class:clamp={!expanded.has(e.index)} onclick={() => toggleExpand(e.index)}>
              {@html narrationHtml(e.text)}
            </button>
          </li>
          {#if e.role === "assistant"}
            {@const end = e.index + 1}
            {#if cuts.has(end)}
              <li class="cut">
                <span class="cut-label">Fin du chapitre {off + cutNumber(end)}</span>
                <input
                  value={cuts.get(end)}
                  oninput={(ev) => renameCut(end, ev.currentTarget.value)}
                  placeholder={`Chapitre ${off + cutNumber(end)}`}
                  aria-label={`Titre du chapitre ${off + cutNumber(end)}`}
                  maxlength="120"
                />
                <button type="button" class="uncut" aria-label="Retirer cette coupure" onclick={() => toggleCut(end)}><Icon name="close" size={14} /></button>
              </li>
            {:else}
              <li class="gap"><button type="button" onclick={() => toggleCut(end)} aria-label="Finir un chapitre ici"><Icon name="scissors" size={14} /> Couper ici</button></li>
            {/if}
          {/if}
        {/each}
      </ol>
    {/if}
  {/if}
</div>

<!-- Ce que l'impression (et donc « Enregistrer en PDF ») montre : tout le livre. -->
<div class="print-all" aria-hidden="true">
  <h1>{bookTitle}</h1>
  {#each chapters as c (c.chapter_index)}
    {#if c.text_md}
      <section>
        <p class="label">Chapitre {off + c.chapter_index + 1}</p>
        <h2>{c.title}</h2>
        <div class="story">{@html chapterHtml(c.text_md)}</div>
      </section>
    {/if}
  {/each}
</div>

<style>
  .print-all {
    display: none;
  }
  @media print {
    :global(body *) {
      visibility: hidden;
    }
    .print-all,
    .print-all :global(*) {
      visibility: visible;
    }
    .print-all {
      display: block;
      position: absolute;
      inset: 0 0 auto 0;
      color: #000;
      background: #fff;
    }
    .print-all h1 {
      font-family: var(--lf-font-display);
      text-transform: uppercase;
      font-size: 2.4rem;
      margin: 30vh 0 0;
      text-align: center;
    }
    .print-all section {
      break-before: page;
    }
    .print-all .story {
      font-size: 12pt;
      line-height: 1.55;
    }
  }
  .share {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: var(--lf-space-6);
    margin-top: var(--lf-space-6);
    padding: var(--lf-space-5);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
  }
  .share h3 {
    margin: 0 0 var(--lf-space-1);
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .share-block {
    display: grid;
    gap: var(--lf-space-3);
    justify-items: start;
    align-content: start;
  }
  .share-block p {
    margin: 0;
    font-size: var(--lf-text-sm);
  }
  .share-row {
    display: flex;
    gap: var(--lf-space-2);
    width: 100%;
    flex-wrap: wrap;
  }
  .share-row input {
    flex: 1;
    min-width: 12rem;
    font: inherit;
    font-size: var(--lf-text-sm);
    color: inherit;
    background: var(--lf-bg);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    padding: var(--lf-space-2) var(--lf-space-3);
  }
  .share-note {
    grid-column: 1 / -1;
    margin: 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-accent);
  }
  .link.danger {
    color: var(--lf-danger, #b3261e);
  }
  .book {
    max-width: 1120px;
    margin: 0 auto;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-16);
  }
  .saga {
    display: flex;
    gap: var(--lf-space-4);
    margin-top: var(--lf-space-2);
    font-size: var(--lf-text-sm);
  }
  .head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--lf-space-4);
    flex-wrap: wrap;
  }
  h1 {
    margin: var(--lf-space-3) 0 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-3xl, 2.4rem);
    line-height: 1.05;
    text-transform: uppercase;
  }
  .head-actions,
  .row {
    display: flex;
    gap: var(--lf-space-2);
    flex-wrap: wrap;
  }
  .error {
    color: var(--lf-danger, #b3261e);
  }
  .dim {
    color: var(--lf-text-dim);
  }
  .layout {
    display: grid;
    grid-template-columns: 260px minmax(0, 1fr);
    gap: var(--lf-space-8);
    margin-top: var(--lf-space-8);
    align-items: start;
  }
  .toc {
    position: sticky;
    top: var(--lf-space-6);
  }
  .toc ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .toc button {
    display: flex;
    align-items: baseline;
    gap: var(--lf-space-2);
    width: 100%;
    padding: var(--lf-space-2) var(--lf-space-3);
    border: 0;
    border-radius: var(--lf-radius-md);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .toc button:hover {
    background: var(--lf-surface);
  }
  .toc button.on {
    background: var(--lf-surface);
    box-shadow: inset 3px 0 0 var(--lf-accent);
  }
  .num {
    font-family: var(--lf-font-label);
    color: var(--lf-text-dim);
    min-width: 1.4em;
  }
  .t {
    flex: 1;
    min-width: 0;
  }
  .todo {
    color: var(--lf-accent);
    font-weight: 700;
  }
  .open .t {
    color: var(--lf-text-dim);
    font-style: italic;
  }
  .page {
    min-width: 0;
    max-width: 68ch;
  }
  .label {
    margin: 0;
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--lf-text-dim);
  }
  h2 {
    margin: var(--lf-space-1) 0 var(--lf-space-6);
    font-family: var(--lf-font-display);
    text-transform: uppercase;
    font-size: var(--lf-text-2xl, 1.8rem);
    line-height: 1.1;
  }
  .story {
    font-family: var(--lf-font-story);
    font-size: 1.15rem;
    line-height: 1.7;
  }
  .story :global(p) {
    margin: 0 0 1em;
  }
  .story :global(p.sep) {
    text-align: center;
    color: var(--lf-text-dim);
    margin: 1.6em 0;
  }
  .blank,
  .hint {
    display: grid;
    gap: var(--lf-space-4);
    justify-items: start;
    padding: var(--lf-space-5);
    border: 1px dashed var(--lf-border);
    border-radius: var(--lf-radius-md);
    margin-bottom: var(--lf-space-6);
  }
  .blank p,
  .hint p {
    margin: 0;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: var(--lf-space-4);
    flex-wrap: wrap;
    margin-top: var(--lf-space-8);
    padding-top: var(--lf-space-4);
    border-top: 1px solid var(--lf-border);
    font-size: var(--lf-text-sm);
  }
  .spacer {
    flex: 1;
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: none;
    padding: 0;
    color: var(--lf-accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .link:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .title-input,
  .text-input,
  .close input,
  .cut input {
    font: inherit;
    color: inherit;
    background: var(--lf-surface);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    padding: var(--lf-space-2) var(--lf-space-3);
  }
  .title-input {
    display: block;
    width: 100%;
    margin: var(--lf-space-1) 0 var(--lf-space-6);
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-xl);
    text-transform: uppercase;
  }
  .text-input {
    width: 100%;
    font-family: var(--lf-font-story);
    font-size: 1.05rem;
    line-height: 1.6;
    margin-bottom: var(--lf-space-4);
    resize: vertical;
  }
  .close {
    display: grid;
    gap: var(--lf-space-2);
    margin: var(--lf-space-6) 0;
  }
  .close label {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .close-row {
    display: flex;
    gap: var(--lf-space-2);
    flex-wrap: wrap;
  }
  .close-row input {
    flex: 1;
    min-width: 12rem;
  }
  .transcript {
    list-style: none;
    margin: var(--lf-space-4) 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
  }
  .t-text {
    display: block;
    width: 100%;
    font: inherit;
    color: inherit;
    text-align: left;
    background: none;
    border: 0;
    padding: 0;
  }
  .transcript .assistant .t-text {
    font-family: var(--lf-font-story);
    line-height: 1.6;
  }
  .transcript .user .t-text {
    padding: var(--lf-space-2) var(--lf-space-3);
    border-left: 3px solid var(--lf-accent);
    background: var(--lf-surface);
    border-radius: 0 var(--lf-radius-md) var(--lf-radius-md) 0;
    font-size: var(--lf-text-sm);
  }
  .t-text :global(p) {
    margin: 0 0 0.6em;
  }
  .cutting .t-text {
    cursor: pointer;
  }
  .clamp {
    display: -webkit-box;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .cut-bar {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-4);
    flex-wrap: wrap;
    margin: var(--lf-space-6) 0 var(--lf-space-4);
    padding: var(--lf-space-3) var(--lf-space-4);
    background: var(--lf-bg);
    border-bottom: 1px solid var(--lf-border);
  }
  .cut-bar p {
    margin: 0;
    font-size: var(--lf-text-sm);
    max-width: 60ch;
  }
  .cut-bar p :global(svg) {
    display: inline;
    vertical-align: -2px;
  }
  .cut-bar strong {
    display: block;
    color: var(--lf-danger, #b3261e);
    font-weight: 600;
  }
  .gap button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-xs, 0.75rem);
    cursor: pointer;
    opacity: 0.35;
    padding: 2px 0;
  }
  .gap button:hover,
  .gap button:focus-visible {
    opacity: 1;
    color: var(--lf-accent);
  }
  .cut {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-3) 0;
    border-top: 2px solid var(--lf-accent);
    flex-wrap: wrap;
  }
  .cut-label {
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--lf-accent);
    font-size: var(--lf-text-sm);
  }
  .cut input {
    flex: 1;
    min-width: 10rem;
  }
  .uncut {
    border: 0;
    background: none;
    color: var(--lf-text-dim);
    cursor: pointer;
    padding: 4px;
  }

  @media (max-width: 900px) {
    .book {
      padding: var(--lf-space-6) var(--lf-space-4) var(--lf-space-16);
    }
    h1 {
      font-size: var(--lf-text-2xl, 1.8rem);
    }
    .layout {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--lf-space-5);
      margin-top: var(--lf-space-5);
    }
    .toc {
      position: static;
    }
    .toc ol {
      flex-direction: row;
      overflow-x: auto;
      scrollbar-width: none;
      gap: var(--lf-space-1);
      padding-bottom: 2px;
    }
    .toc li {
      flex: 0 0 auto;
      max-width: 70vw;
    }
    .toc button {
      border: 1px solid var(--lf-border);
      white-space: nowrap;
    }
    .toc .t {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .toc button.on {
      box-shadow: inset 0 -3px 0 var(--lf-accent);
    }
    .story {
      font-size: 1.08rem;
    }
    .gap button {
      opacity: 0.6;
    }
  }
</style>
