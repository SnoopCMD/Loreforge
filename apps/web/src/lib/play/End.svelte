<script lang="ts">
  import { fly } from "svelte/transition";
  import { ApiError, createSequel } from "../api";
  import { go } from "../router.svelte";
  import Button from "../ui/Button.svelte";
  import Eyebrow from "../ui/Eyebrow.svelte";

  // Fin de partie : le résumé écrit par le MJ.
  let {
    title,
    summary,
    bibleId,
    sessionId,
  }: { title: string; summary: string | null; bibleId: string | null; sessionId: string } = $props();

  // « Jouer la suite » : même univers, même personnage ; la nouvelle partie
  // hérite de ce qui s'est passé ici (histoire, quêtes ouvertes, sac).
  let starting = $state(false);
  let sequelError = $state<string | null>(null);
  async function sequel() {
    starting = true;
    sequelError = null;
    try {
      const { session_id } = await createSequel(sessionId);
      go(`/partie/${session_id}`);
    } catch (err) {
      sequelError = err instanceof ApiError ? err.message : "Impossible de lancer la suite.";
      starting = false;
    }
  }

  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");

  /** Markdown du résumé : titres, listes, paragraphes. */
  function html(md: string): string {
    const out: string[] = [];
    let list = false;
    for (const raw of md.split("\n")) {
      const line = raw.trim();
      const item = line.match(/^[-*] (.*)/);
      if (list && !item) {
        out.push("</ul>");
        list = false;
      }
      if (!line) continue;
      const head = line.match(/^#{1,4} (.*)/);
      if (head) out.push(`<h2>${inline(head[1])}</h2>`);
      else if (item) {
        if (!list) out.push("<ul>");
        list = true;
        out.push(`<li>${inline(item[1])}</li>`);
      } else out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push("</ul>");
    return out.join("");
  }
</script>

<div class="end">
  <article in:fly={{ y: 16, duration: 500 }}>
    <Eyebrow text={`${title} · Fin de partie`} />
    <h1>La chronique</h1>
    <div class="summary">
      {#if summary}{@html html(summary)}{:else}<p>Le résumé de cette partie n'est pas disponible.</p>{/if}
    </div>
    <div class="row">
      <Button onclick={sequel} disabled={starting}>{starting ? "La suite se prépare…" : "Jouer la suite"}</Button>
      <Button variant="secondary" href={`#/partie/${sessionId}/livre`}>Le livre de la partie</Button>
      {#if bibleId}<Button variant="ghost" href={`#/univers/${bibleId}/jouer`}>Nouvelle partie dans cet univers</Button>{/if}
      <Button variant="ghost" href="#/">Retour à l'accueil</Button>
    </div>
    {#if sequelError}<p class="error" role="alert">{sequelError}</p>{/if}
  </article>
</div>

<style>
  .end {
    display: grid;
    justify-items: center;
    min-height: 100dvh;
    padding: var(--lf-space-16) var(--lf-space-5);
    background: var(--lf-bg);
    color: var(--lf-text);
  }
  article {
    display: grid;
    gap: var(--lf-space-5);
    width: min(720px, 100%);
  }
  h1 {
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-3xl);
    font-weight: 400;
    text-transform: uppercase;
    line-height: 1;
  }
  .summary {
    font-family: var(--lf-font-story);
    font-size: 1.12rem;
    line-height: 1.7;
  }
  .summary :global(h2) {
    margin: 1.4em 0 0.4em;
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-lg);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--lf-accent);
  }
  .summary :global(p + p) {
    margin-top: 0.8em;
  }
  .summary :global(ul) {
    padding-left: 1.2em;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-3);
    margin-top: var(--lf-space-4);
  }
  .error {
    margin-top: var(--lf-space-3);
    color: var(--lf-danger);
  }
</style>
