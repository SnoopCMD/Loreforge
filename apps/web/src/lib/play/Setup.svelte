<script lang="ts">
  import Thinking from "../ui/Thinking.svelte";
  import { untrack } from "svelte";
  import { fade, fly } from "svelte/transition";
  import { ApiError, setTrame, suggestTrames } from "../api";
  import Button from "../ui/Button.svelte";
  import Eyebrow from "../ui/Eyebrow.svelte";
  import type { Game } from "./game.svelte";

  // Mise en place d'une partie : un fil rouge (facultatif), puis les zones
  // floues de la bible que cette partie va traverser, puis la scène 1.
  let { game, title }: { game: Game; title: string } = $props();

  let step = $state<"trame" | "questions">("trame");
  // Partie lancée sur une trame de l'atelier : son fil rouge est déjà posé, retouchable.
  let trame = $state(untrack(() => game.state?.trame ?? ""));
  let ideas = $state<string[]>([]);
  let questions = $state<string[]>([]);
  let answers = $state<string[]>([]);
  let working = $state(false);
  let message = $state<string | null>(null);

  async function suggest() {
    working = true;
    message = null;
    try {
      ideas = await suggestTrames(game.id);
    } catch (err) {
      message = err instanceof ApiError ? err.message : "Aucune piste pour l'instant : écrivez la vôtre.";
    } finally {
      working = false;
    }
  }

  async function confirmTrame(e: SubmitEvent) {
    e.preventDefault();
    working = true;
    message = null;
    try {
      const res = await setTrame(game.id, trame.trim());
      questions = res.setup_questions ?? [];
      answers = questions.map(() => "");
      step = "questions";
    } catch (err) {
      message = err instanceof ApiError ? err.message : "Le fil rouge n'a pas pu être posé. Réessayez.";
    } finally {
      working = false;
    }
  }

  function open(e: SubmitEvent) {
    e.preventDefault();
    void game.setup(answers);
  }
</script>

<div class="setup">
  <div class="sheet" in:fly={{ y: 16, duration: 400 }}>
    <Eyebrow text={`${title}${(game.state?.episode ?? 1) > 1 ? ` · Épisode ${game.state?.episode}` : ""} · Mise en place`} />

    {#if step === "trame"}
      <h1>Le fil rouge</h1>
      <p class="lead">
        {#if (game.state?.episode ?? 1) > 1}
          La suite reprend le fil rouge de l'épisode précédent : gardez-le, réorientez-le, ou demandez des pistes qui
          prolongent l'histoire.
        {:else}
          Une intention pour cette partie, pas un synopsis. Laissez vide pour que l'histoire trouve sa direction en jouant.
        {/if}
      </p>
      <form onsubmit={confirmTrame}>
        <textarea bind:value={trame} maxlength="500" rows={trame.length > 160 ? 7 : 3} placeholder="Retrouver celle qui a vendu la fiole…"></textarea>
        {#if ideas.length}
          <div class="ideas" in:fade>
            {#each ideas as idea (idea)}
              <button type="button" class="idea" onclick={() => (trame = idea)}>{idea}</button>
            {/each}
          </div>
        {/if}
        <div class="row">
          <Button variant="ghost" type="button" disabled={working} onclick={suggest}>Deux pistes du MJ</Button>
          <Button type="submit" disabled={working}>{trame.trim() ? "Poser ce fil rouge" : "Continuer sans"}</Button>
        </div>
      </form>
    {:else}
      <h1>{questions.length ? "Zones floues" : "Tout est prêt"}</h1>
      <p class="lead">
        {questions.length
          ? "Ce que votre bible laisse dans l'ombre et que cette partie va croiser. Établissez-le, ou laissez vide pour que le MJ improvise."
          : "Rien de flou ne bloque cette partie."}
      </p>
      <form onsubmit={open}>
        {#each questions as q, i (i)}
          <label class="question">
            <span>{q}</span>
            <input bind:value={answers[i]} maxlength="4000" />
          </label>
        {/each}
        <div class="row">
          <Button loading={game.busy} type="submit" size="lg" disabled={game.busy}>
            {game.busy ? "La scène s'ouvre…" : "Ouvrir la scène 1"}
          </Button>
        </div>
      </form>
      {#if game.busy}
        <div class="live" in:fade><Thinking text={game.live ? "Le narrateur prend la parole…" : "Le narrateur relit votre univers…"} /></div>
      {/if}
    {/if}

    {#if message ?? game.error}<p class="msg">{message ?? game.error}</p>{/if}
  </div>
</div>

<style>
  .setup {
    display: grid;
    place-items: center;
    min-height: 100dvh;
    padding: var(--lf-space-8) var(--lf-space-5);
    background:
      radial-gradient(100% 70% at 20% 10%, var(--lf-accent-soft), transparent 60%),
      radial-gradient(80% 60% at 90% 90%, var(--lf-live-soft), transparent 60%),
      var(--lf-bg);
    color: var(--lf-text);
  }
  .sheet {
    display: grid;
    gap: var(--lf-space-4);
    width: min(640px, 100%);
    padding: var(--lf-space-10) var(--lf-space-8);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
    box-shadow: var(--lf-shadow-lg);
  }
  h1 {
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-2xl);
    font-weight: 400;
    text-transform: uppercase;
    line-height: 1;
  }
  .lead {
    font-family: var(--lf-font-story);
    font-size: 1.08rem;
    color: var(--lf-text-dim);
  }
  form {
    display: grid;
    gap: var(--lf-space-4);
  }
  textarea,
  input {
    width: 100%;
    padding: 0.7rem 0.9rem;
    border: 1px solid var(--lf-border-strong);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface-raised);
    color: var(--lf-text);
    font: inherit;
    font-family: var(--lf-font-story);
    font-size: 1.02rem;
    resize: vertical;
  }
  textarea:focus,
  input:focus {
    outline: none;
    border-color: var(--lf-accent);
  }
  .ideas {
    display: grid;
    gap: var(--lf-space-2);
  }
  .idea {
    padding: var(--lf-space-3) var(--lf-space-4);
    border: 1px dashed var(--lf-border-strong);
    border-radius: var(--lf-radius-md);
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-family: var(--lf-font-story);
    text-align: left;
    cursor: pointer;
  }
  .idea:hover {
    border-color: var(--lf-accent);
    background: var(--lf-accent-soft);
  }
  .question {
    display: grid;
    gap: var(--lf-space-2);
  }
  .question span {
    font-family: var(--lf-font-story);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--lf-space-3);
  }
  .live {
    color: var(--lf-live);
    font-size: var(--lf-text-sm);
    animation: breathe 1.6s var(--lf-ease) infinite alternate;
  }
  @keyframes breathe {
    from {
      opacity: 0.45;
    }
  }
  .msg {
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
</style>
