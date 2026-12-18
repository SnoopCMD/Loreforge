<script lang="ts">
  import { untrack } from "svelte";
  import { ApiError, getPublicBook, type PublicBook } from "../lib/api";
  import { bookMarkdown, chapterHtml, downloadText, fileSlug } from "../lib/book";
  import Button from "../lib/ui/Button.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Logo from "../lib/ui/Logo.svelte";

  // Un livre partagé, lu sans compte : tous les chapitres écrits, à la suite.
  let { token }: { token: string } = $props();

  let book = $state<PublicBook | null>(null);
  let error = $state<string | null>(null);

  getPublicBook(untrack(() => token))
    .then((b) => {
      book = b;
      document.title = `${b.title} · Le livre`;
    })
    .catch((err) => {
      error =
        err instanceof ApiError && err.status === 404
          ? "Ce livre n'est plus partagé, ou le lien est incomplet."
          : "Le livre n'a pas pu être chargé. Réessayez dans un instant.";
    });

  const subtitle = $derived(book?.character_name ? `Les aventures de ${book.character_name}` : null);

  function jump(index: number) {
    document.getElementById(`chapitre-${index}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function exportMarkdown() {
    if (!book) return;
    downloadText(`${fileSlug(book.title)}.md`, bookMarkdown(book.title, book.chapters, subtitle, book.chapter_offset ?? 0));
  }
</script>

<div class="public">
  <header class="top">
    <a href="#/" class="brand" aria-label="Loreforge"><Logo size={26} /></a>
    {#if book}
      <div class="tools">
        <Button variant="ghost" size="sm" onclick={exportMarkdown}><Icon name="download" size={16} /> .md</Button>
        <Button variant="ghost" size="sm" onclick={() => print()}><Icon name="book" size={16} /> Imprimer</Button>
      </div>
    {/if}
  </header>

  {#if error}
    <p class="center">{error}</p>
  {:else if !book}
    <div class="center" aria-busy="true"><Logo size={40} /></div>
  {:else}
    <article class="volume">
      <header class="cover">
        <Eyebrow text="Le livre de la partie" />
        <h1>{book.title}</h1>
        {#if subtitle}<p class="subtitle">{subtitle}{(book.episode ?? 1) > 1 ? ` · Tome ${book.episode}` : ""}</p>{:else if (book.episode ?? 1) > 1}<p class="subtitle">Tome {book.episode}</p>{/if}
      </header>

      {#if book.chapters.length === 0}
        <p class="center">Aucun chapitre n'est encore écrit.</p>
      {:else}
        <nav class="toc" aria-label="Sommaire">
          <ol>
            {#each book.chapters as c, i (c.chapter_index)}
              <li><button type="button" onclick={() => jump(i)}><span class="num">{(book.chapter_offset ?? 0) + i + 1}</span> {c.title}</button></li>
            {/each}
          </ol>
        </nav>

        {#each book.chapters as c, i (c.chapter_index)}
          <section class="chapter" id={`chapitre-${i}`}>
            <p class="label">Chapitre {(book.chapter_offset ?? 0) + i + 1}</p>
            <h2>{c.title}</h2>
            <div class="story">{@html chapterHtml(c.text_md)}</div>
          </section>
        {/each}
        {#if !book.finished}<p class="tbc">À suivre…</p>{/if}
      {/if}
    </article>
  {/if}
</div>

<style>
  .public {
    min-height: 100dvh;
    background: var(--lf-bg);
    padding-bottom: max(var(--lf-space-16), env(safe-area-inset-bottom));
  }
  .top {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: max(var(--lf-space-3), env(safe-area-inset-top)) var(--lf-space-5) var(--lf-space-3);
    background: color-mix(in srgb, var(--lf-bg) 88%, transparent);
    backdrop-filter: blur(8px);
  }
  .brand {
    display: inline-flex;
    color: inherit;
    text-decoration: none;
  }
  .tools {
    display: flex;
    gap: var(--lf-space-1);
  }
  .center {
    display: grid;
    place-items: center;
    min-height: 60dvh;
    padding: var(--lf-space-6);
    text-align: center;
    color: var(--lf-text-dim);
  }
  .volume {
    max-width: 68ch;
    margin: 0 auto;
    padding: 0 var(--lf-space-5);
  }
  .cover {
    padding: var(--lf-space-16) 0 var(--lf-space-10);
    text-align: center;
    display: grid;
    justify-items: center;
  }
  h1 {
    margin: var(--lf-space-3) 0 0;
    font-family: var(--lf-font-display);
    font-size: clamp(2.2rem, 8vw, 3.6rem);
    line-height: 1;
    text-transform: uppercase;
  }
  .subtitle {
    margin: var(--lf-space-3) 0 0;
    font-family: var(--lf-font-story);
    font-style: italic;
    font-size: 1.2rem;
    color: var(--lf-text-dim);
  }
  .toc ol {
    list-style: none;
    margin: 0 0 var(--lf-space-10);
    padding: var(--lf-space-4) 0;
    border-block: 1px solid var(--lf-border);
  }
  .toc button {
    border: 0;
    background: none;
    padding: var(--lf-space-1) 0;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .toc button:hover {
    color: var(--lf-accent);
  }
  .num {
    display: inline-block;
    min-width: 1.6em;
    font-family: var(--lf-font-label);
    color: var(--lf-text-dim);
  }
  .chapter {
    padding-top: var(--lf-space-10);
    scroll-margin-top: 4rem;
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
  .tbc {
    margin-top: var(--lf-space-10);
    text-align: center;
    font-family: var(--lf-font-story);
    font-style: italic;
    color: var(--lf-text-dim);
  }
  @media (max-width: 600px) {
    .story {
      font-size: 1.08rem;
    }
    .cover {
      padding-top: var(--lf-space-10);
    }
  }
  @media print {
    .top,
    .toc {
      display: none;
    }
    .public {
      background: #fff;
      color: #000;
    }
    .cover {
      padding-top: 30vh;
    }
    .chapter {
      break-before: page;
    }
    .story {
      font-size: 12pt;
      line-height: 1.55;
    }
  }
</style>
