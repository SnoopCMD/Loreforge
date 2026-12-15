<script lang="ts">
  import { untrack } from "svelte";
  import { getBible } from "../lib/api";
  import End from "../lib/play/End.svelte";
  import { Game } from "../lib/play/game.svelte";
  import Scene from "../lib/play/Scene.svelte";
  import Setup from "../lib/play/Setup.svelte";
  import { legacy } from "../lib/router.svelte";
  import Button from "../lib/ui/Button.svelte";
  import Logo from "../lib/ui/Logo.svelte";
  import { styleFromVars } from "../lib/theme/universe";

  // Une partie solo, en plein écran et aux couleurs de son univers :
  // mise en place, scène, puis chronique de fin.
  let { id }: { id: string } = $props();

  // La route recrée ce composant à chaque partie ({#key}) : l'id est fixe.
  const game = new Game(untrack(() => id));
  let title = $state("");
  void game.load().then(async () => {
    if (!game.state) return;
    try {
      title = (await getBible(game.state.bible_id)).title;
    } catch {
      /* titre facultatif */
    }
  });

  const status = $derived(game.state?.status);
  let summary = $state<string | null>(null);
  $effect(() => {
    if (game.state?.summary_md) summary = game.state.summary_md;
  });

  async function finish() {
    const text = await game.finish();
    if (text) summary = text;
  }
</script>

<div class="play" data-theme-scope style={styleFromVars(game.themeVars)}>
  {#if game.loadError}
    <div class="center">
      <p>{game.loadError}</p>
      <Button href="#/">Retour à l'accueil</Button>
    </div>
  {:else if !game.state}
    <div class="center" aria-busy="true"><Logo size={40} /></div>
  {:else if game.state.mode === "table" || status === "lobby"}
    <div class="center">
      <p>Les parties à plusieurs se jouent encore dans l'interface actuelle.</p>
      <Button href={legacy(`/session/${id}`)}>Ouvrir la table</Button>
    </div>
  {:else if status === "setup"}
    <Setup {game} {title} />
  {:else if status === "finished"}
    <End {title} {summary} bibleId={game.state.bible_id} sessionId={id} />
  {:else}
    <Scene {game} {title} onfinish={finish} />
  {/if}
</div>

<style>
  .play {
    min-height: 100dvh;
    background: var(--lf-bg);
    color: var(--lf-text);
  }
  .center {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: var(--lf-space-4);
    min-height: 100dvh;
    padding: var(--lf-space-8);
    text-align: center;
  }
</style>
