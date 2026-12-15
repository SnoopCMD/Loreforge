<script lang="ts">
  import Thinking from "../ui/Thinking.svelte";
  import { onMount, tick } from "svelte";
  import { fade, fly } from "svelte/transition";
  import {
    ApiError,
    createWritingThread,
    deleteWritingThread,
    getWritingThread,
    listWritingThreads,
    planWriting,
    sendWritingMessage,
    type EditPlan,
    type WritingMessage,
    type WritingThread,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import EditReview from "./EditReview.svelte";
  import { portal } from "../ui/portal";
  import { mdHtml } from "./md";

  // Session d'écriture (reprise de la v1) : on jette ses idées en vrac, le
  // partenaire d'écriture reformule, questionne et relie au canon — sans jamais
  // écrire dans la bible de lui-même. « Intégrer » relit le fil et propose des
  // blocs, que l'auteur corrige et range avant de les ajouter.
  let {
    bibleId,
    initialThread = null,
    initialText = "",
    onclose,
    onapplied,
  }: {
    bibleId: string;
    initialThread?: string | null;
    /** Texte prérempli : une piste ouverte de la vue d'ensemble, par exemple. */
    initialText?: string;
    onclose: () => void;
    onapplied?: () => void;
  } = $props();

  let threads = $state<WritingThread[]>([]);
  let currentId = $state<string | null>(null);
  let messages = $state<WritingMessage[]>([]);
  // svelte-ignore state_referenced_locally
  let input = $state(initialText);
  let streaming = $state<string | null>(null);
  let busy = $state<"load" | "send" | "integrate" | "apply" | null>("load");
  let error = $state<string | null>(null);

  // Relecture avant ajout à la bible.
  let plan = $state<EditPlan | null>(null);
  let applied = $state<string | null>(null);

  let feedEl = $state<HTMLElement | null>(null);
  let inputEl = $state<HTMLTextAreaElement | null>(null);

  const fail = (err: unknown, fallback: string) => (error = err instanceof ApiError ? err.message : fallback);

  async function scrollDown() {
    await tick();
    feedEl?.scrollTo({ top: feedEl.scrollHeight, behavior: "smooth" });
  }

  onMount(async () => {
    try {
      threads = await listWritingThreads(bibleId);
      // Une piste à creuser ouvre une session neuve ; sinon on reprend la dernière.
      const start = initialThread && threads.some((t) => t.id === initialThread) ? initialThread : threads[0]?.id;
      if (start && !initialText) await open(start);
      else await newThread();
    } catch (err) {
      fail(err, "Les sessions d'écriture sont indisponibles.");
    } finally {
      busy = null;
      inputEl?.focus();
    }
  });

  async function open(id: string) {
    error = null;
    plan = null;
    applied = null;
    currentId = id;
    messages = [];
    busy = "load";
    try {
      messages = (await getWritingThread(bibleId, id)).messages;
      await scrollDown();
    } catch (err) {
      fail(err, "Cette session est introuvable.");
    } finally {
      busy = null;
    }
  }

  async function newThread() {
    error = null;
    try {
      const t = await createWritingThread(bibleId);
      threads = [t, ...threads];
      currentId = t.id;
      messages = [];
      plan = null;
      applied = null;
      inputEl?.focus();
    } catch (err) {
      fail(err, "La session n'a pas pu être ouverte.");
    }
  }

  let confirmDelete = $state(false);
  async function removeThread() {
    if (!currentId) return;
    const id = currentId;
    try {
      await deleteWritingThread(bibleId, id);
      threads = threads.filter((t) => t.id !== id);
      confirmDelete = false;
      if (threads[0]) await open(threads[0].id);
      else await newThread();
    } catch (err) {
      fail(err, "La session n'a pas pu être supprimée.");
    }
  }

  async function send(e?: Event) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || busy || !currentId) return;
    const id = currentId;
    error = null;
    applied = null;
    input = "";
    messages = [...messages, { role: "user", content: text }];
    streaming = "";
    busy = "send";
    await scrollDown();
    try {
      const title = await sendWritingMessage(bibleId, id, text, (chunk) => {
        streaming = (streaming ?? "") + chunk;
        void scrollDown();
      });
      messages = [...messages, { role: "assistant", content: streaming ?? "" }];
      threads = threads
        .map((t) => (t.id === id ? { ...t, title, updated_at: Date.now(), message_count: (t.message_count ?? 0) + 2 } : t))
        .sort((a, b) => b.updated_at - a.updated_at);
    } catch (err) {
      // Le tour n'est pas enregistré côté serveur : on rend sa saisie à l'auteur.
      messages = messages.slice(0, -1);
      input = text;
      fail(err, "La réponse s'est interrompue. Réessayez.");
    } finally {
      streaming = null;
      busy = null;
      inputEl?.focus();
    }
  }

  function onInputKey(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) void send(e);
  }

  // « Il manque quelque chose » : l'auteur dit ce que le plan a oublié,
  // et le plan est refait en en tenant compte.
  let missing = $state("");
  let missingOpen = $state(false);

  async function integrate(instruction = "") {
    if (!currentId || !messages.length) return;
    const id = currentId;
    busy = "integrate";
    error = null;
    try {
      plan = await planWriting(bibleId, id, instruction);
      missingOpen = false;
    } catch (err) {
      fail(err, "La relecture de la session a échoué.");
    } finally {
      busy = null;
    }
  }

  const current = $derived(threads.find((t) => t.id === currentId) ?? null);
  const dateFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape" && !busy) onclose();
  }

  const STARTERS = [
    "J'ai une idée de lieu, mais elle est encore floue…",
    "Aide-moi à trouver ce que veut vraiment un personnage.",
    "Qu'est-ce qui manque à cet univers pour bien jouer ?",
  ];
</script>

<svelte:window onkeydown={onKey} />

<div class="layer" use:portal>
  <div class="scrim" transition:fade={{ duration: 180 }} onclick={() => !busy && onclose()} aria-hidden="true"></div>
  <div class="modal" role="dialog" aria-modal="true" aria-label="Session d'écriture" transition:fly={{ y: 24, duration: 280 }}>
    <header class="top">
      <h2><Icon name="feather" size={20} /> Session d'écriture</h2>
      <p class="sub">Jetez vos idées en vrac : votre partenaire reformule, questionne et relie au canon. Rien n'entre dans la bible sans votre accord.</p>
      <button class="close" onclick={onclose} aria-label="Fermer" disabled={busy === "send" || busy === "apply"}><Icon name="close" /></button>
    </header>

    <div class="body">
      <nav class="threads" aria-label="Sessions">
        <Button size="sm" variant="secondary" onclick={newThread} disabled={!!busy}><Icon name="plus" size={15} /> Nouvelle session</Button>
        <ul>
          {#each threads as t (t.id)}
            <li>
              <button class="thread" class:on={t.id === currentId} onclick={() => open(t.id)} disabled={!!busy}>
                <span class="t-title">{t.title}</span>
                <span class="t-sub">{dateFmt.format(t.updated_at)}{#if t.message_count} · {t.message_count} messages{/if}</span>
              </button>
            </li>
          {/each}
        </ul>
      </nav>

      <section class="main">
        {#if plan}
          <div class="review" in:fade={{ duration: 150 }}>
            <div class="review-head">
              <h3>Ce qui rejoindrait la bible</h3>
              <p class="hint">Chaque modification est montrée à sa place. Rien n'est écrit avant « Appliquer ».</p>
            </div>
            <div class="missing">
              {#if missingOpen}
                <textarea
                  rows="3"
                  bind:value={missing}
                  placeholder="Ce que le plan a oublié (ex. « leur origine : le père, la journée où elles le tuent ; leurs caractères ; mettre à jour la fiche des Jumelles »)."
                  aria-label="Ce qui manque"
                ></textarea>
                <div class="missing-actions">
                  <button type="button" class="link" onclick={() => (missingOpen = false)} disabled={busy === "integrate"}>Annuler</button>
                  <Button loading={busy === "integrate"} size="sm" onclick={() => integrate(missing.trim())} disabled={busy === "integrate" || !missing.trim()}>
                    {busy === "integrate" ? "Relecture…" : "Refaire le plan"}
                  </Button>
                </div>
              {:else}
                <button type="button" class="link" onclick={() => (missingOpen = true)}>Il manque quelque chose ?</button>
              {/if}
            </div>
            {#key plan}
            <EditReview
              {bibleId}
              {plan}
              applyLabel="Appliquer à la bible"
              oncancel={() => (plan = null)}
              ondone={(_s, n) => {
                plan = null;
                applied = `${n} modification${n > 1 ? "s" : ""} appliquée${n > 1 ? "s" : ""} à la bible.`;
                onapplied?.();
              }}
            />
            {/key}
          </div>
        {:else}
          <div class="feed" bind:this={feedEl} aria-live="polite">
            {#if busy === "load"}
              <Thinking text="Chargement…" />
            {:else if !messages.length && streaming === null}
              <div class="welcome">
                <p>Par quoi commencer ?</p>
                {#each STARTERS as s (s)}
                  <button class="starter" onclick={() => { input = s; inputEl?.focus(); }}>{s}</button>
                {/each}
              </div>
            {/if}
            {#each messages as m, i (i)}
              <div class="msg {m.role}">
                {#if m.role === "assistant"}{@html mdHtml(m.content)}{:else}<p>{m.content}</p>{/if}
              </div>
            {/each}
            {#if streaming !== null}
              <div class="msg assistant">
                {#if streaming}{@html mdHtml(streaming)}{:else}<Thinking text="Votre partenaire réfléchit…" />{/if}
              </div>
            {/if}
          </div>

          {#if applied}<p class="applied" transition:fade={{ duration: 150 }}><Icon name="check" size={14} /> {applied}</p>{/if}

          <form class="composer" onsubmit={send}>
            <textarea
              bind:this={inputEl}
              bind:value={input}
              rows="3"
              maxlength="8000"
              placeholder="Une idée, une question, un bout de scène… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)"
              onkeydown={onInputKey}
              disabled={busy === "load"}
            ></textarea>
            <div class="composer-bar">
              {#if current && messages.length}
                {#if confirmDelete}
                  <span class="confirm">Supprimer cette session ?</span>
                  <Button size="sm" variant="danger" onclick={removeThread}>Supprimer</Button>
                  <Button size="sm" variant="ghost" onclick={() => (confirmDelete = false)}>Annuler</Button>
                {:else}
                  <button type="button" class="link" onclick={() => (confirmDelete = true)} disabled={!!busy}>Supprimer la session</button>
                {/if}
              {/if}
              <span class="grow"></span>
              <Button loading={busy === "integrate"} size="sm" variant="secondary" onclick={() => integrate()} disabled={!!busy || !messages.length}>
                <Icon name="wand" size={15} /> {busy === "integrate" ? "Relecture…" : "Intégrer à la bible"}
              </Button>
              <Button size="sm" type="submit" disabled={!!busy || !input.trim()}>
                <Icon name="arrow" size={15} /> Envoyer
              </Button>
            </div>
          </form>
        {/if}
        {#if error}<p class="error" role="alert">{error}</p>{/if}
      </section>
    </div>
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
    max-width: 70ch;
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
    color: var(--lf-text);
  }
  .body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 240px minmax(0, 1fr);
  }
  .threads {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
    min-height: 0;
    padding: var(--lf-space-3);
    border-right: 1px solid var(--lf-border);
    background: var(--lf-bg);
  }
  .threads ul {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .thread {
    display: grid;
    width: 100%;
    padding: 8px 10px;
    border: 1px solid transparent;
    border-radius: 10px;
    background: none;
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .thread:hover {
    background: var(--lf-surface);
  }
  .thread.on {
    border-color: var(--lf-border);
    background: var(--lf-surface);
  }
  .t-title {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: var(--lf-text-sm);
    font-weight: 600;
  }
  .t-sub {
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .main {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .feed {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
    padding: var(--lf-space-4) var(--lf-space-6, 32px);
  }
  .msg {
    max-width: 72ch;
    line-height: 1.6;
  }
  .msg :global(p),
  .msg :global(ul),
  .msg :global(ol) {
    margin: 0 0 0.6em;
  }
  .msg :global(:last-child) {
    margin-bottom: 0;
  }
  .msg :global(h4) {
    margin: 0.5em 0 0.3em;
    font-family: var(--lf-font-display);
  }
  .msg.user {
    align-self: flex-end;
    padding: 10px 14px;
    border-radius: 14px 14px 4px 14px;
    background: color-mix(in srgb, var(--lf-accent) 12%, var(--lf-bg));
    white-space: pre-wrap;
  }
  .msg.assistant {
    align-self: flex-start;
    font-family: var(--lf-font-serif, Georgia, serif);
  }
  .thinking {
    color: var(--lf-text-dim);
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }
  .welcome {
    display: grid;
    justify-items: start;
    gap: 8px;
    margin: auto 0;
    color: var(--lf-text-dim);
  }
  .welcome p {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
    color: var(--lf-text);
  }
  .starter {
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px dashed var(--lf-border);
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .starter:hover {
    border-style: solid;
    color: var(--lf-text);
  }
  .composer {
    display: grid;
    gap: 8px;
    padding: var(--lf-space-3) var(--lf-space-6, 32px) var(--lf-space-4);
    border-top: 1px solid var(--lf-border);
  }
  textarea {
    width: 100%;
    padding: 10px 12px;
    border-radius: var(--lf-radius-md, 12px);
    border: 1px solid var(--lf-border);
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
    line-height: 1.5;
    resize: vertical;
  }
  .composer-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .grow {
    flex: 1;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    font-size: var(--lf-text-sm);
    text-decoration: underline;
    cursor: pointer;
  }
  .confirm {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .review {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: grid;
    align-content: start;
    gap: var(--lf-space-3);
    padding: var(--lf-space-4) var(--lf-space-6, 32px);
  }
  .missing {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--lf-space-2);
  }
  .missing textarea {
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
  .missing-actions {
    display: flex;
    align-self: flex-end;
    align-items: center;
    gap: var(--lf-space-3);
  }
  .review-head h3 {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-lg);
  }
  .review-head p {
    margin: 4px 0 0;
  }
  .hint,
  .empty {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .applied,
  .error {
    margin: 0;
    padding: 0 var(--lf-space-6, 32px) var(--lf-space-2);
    font-size: var(--lf-text-sm);
  }
  .applied {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--lf-accent);
  }
  .error {
    color: var(--lf-danger, #b3261e);
  }
  @media (max-width: 760px) {
    .modal {
      inset: var(--lf-space-4) 0 0;
      padding-bottom: env(safe-area-inset-bottom);
      border-radius: var(--lf-radius-xl) var(--lf-radius-xl) 0 0;
    }
    .body {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
    }
    .threads {
      flex-direction: row;
      align-items: center;
      border-right: 0;
      border-bottom: 1px solid var(--lf-border);
      overflow-x: auto;
    }
    .threads ul {
      display: flex;
      gap: 4px;
      overflow: visible;
    }
    .thread {
      width: 180px;
    }
    .feed,
    .composer,
    .review,
    .top {
      padding-left: var(--lf-space-4);
      padding-right: var(--lf-space-4);
    }
  }
</style>
