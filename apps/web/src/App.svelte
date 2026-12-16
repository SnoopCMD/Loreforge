<script lang="ts">
  import UpdateNotice from "./lib/UpdateNotice.svelte";
  import IosInstallHelp from "./lib/pwa/IosInstallHelp.svelte";
  import { route, go } from "./lib/router.svelte";
  import { auth, refreshUser } from "./lib/session.svelte";
  import AppShell from "./lib/shell/AppShell.svelte";
  import Logo from "./lib/ui/Logo.svelte";
  import Landing from "./routes/Landing.svelte";
  import SignIn from "./routes/SignIn.svelte";
  import Home from "./routes/Home.svelte";
  import Library from "./routes/Library.svelte";
  import Codex from "./routes/Codex.svelte";
  import Launch from "./routes/Launch.svelte";
  import Play from "./routes/Play.svelte";
  import Games from "./routes/Games.svelte";
  import Book from "./routes/Book.svelte";
  import PublicBook from "./routes/PublicBook.svelte";
  import NewGame from "./routes/NewGame.svelte";
  import DesignSystem from "./routes/DesignSystem.svelte";

  // Écrans publics (sans compte) et écrans connectés (dans la coque).
  const PUBLIC = new Set(["/", "/connexion", "/design"]);

  // #/univers/:id → atelier de la bible (codex) ; …/carte → son volet Carte.
  const universeId = $derived(route.path.match(/^\/univers\/([^/]+)(?:\/codex(?:\/fiches|\/bible|\/frise|\/trames|\/carte|\/galerie|\/a-faire)?)?$/)?.[1] ?? null);
  // #/univers/:id/jouer → lancer une partie ; #/partie/:id → la partie, en plein écran.
  // #/univers/:id/jouer/:entrée → « Jouer ici » (R5) : la partie s'ouvre sur ce lieu ou cette quête.
  const launchMatch = $derived(route.path.match(/^\/univers\/([^/]+)\/jouer(?:\/([^/]+))?$/));
  const launchId = $derived(launchMatch?.[1] ?? null);
  const openingId = $derived(launchMatch?.[2] ?? null);
  const playId = $derived(route.path.match(/^\/partie\/([^/]+)$/)?.[1] ?? null);
  // #/partie/:id/livre → le livre de la partie (chapitres romancés).
  // #/livre/:jeton → un livre partagé, lisible sans compte.
  const sharedBook = $derived(route.path.match(/^\/livre\/([^/]+)$/)?.[1] ?? null);
  const bookId = $derived(route.path.match(/^\/partie\/([^/]+)\/livre$/)?.[1] ?? null);

  void refreshUser();

  // Un écran connecté demandé sans compte renvoie vers la connexion ; la page
  // de connexion, une fois connecté, renvoie vers l'accueil.
  $effect(() => {
    if (auth.user === undefined) return;
    if (!auth.user && !PUBLIC.has(route.path) && !sharedBook) go("/connexion");
    if (auth.user && route.path === "/connexion") go("/");
  });
</script>

<UpdateNotice />
<IosInstallHelp />

{#if sharedBook}
  {#key sharedBook}<PublicBook token={sharedBook} />{/key}
{:else if auth.user === undefined}
  <div class="splash" aria-busy="true" aria-label="Chargement"><Logo size={40} /></div>
{:else if auth.user && playId}
  {#key playId}<Play id={playId} />{/key}
{:else if auth.user}
  <AppShell>
    {#if route.path === "/bibliotheque"}
      <Library />
    {:else if route.path === "/parties"}
      <Games />
    {:else if route.path === "/parties/nouvelle"}
      <NewGame />
    {:else if bookId}
      {#key bookId}<Book id={bookId} />{/key}
    {:else if launchId}
      {#key route.path}<Launch id={launchId} opening={openingId} />{/key}
    {:else if universeId}
      {#key universeId}<Codex id={universeId} />{/key}
    {:else if route.path === "/design"}
      <DesignSystem />
    {:else}
      <Home />
    {/if}
  </AppShell>
{:else if route.path === "/connexion"}
  <SignIn />
{:else if route.path === "/design"}
  <div class="public-page"><DesignSystem /></div>
{:else}
  <Landing />
{/if}

<style>
  .splash {
    display: grid;
    place-items: center;
    min-height: 100dvh;
    animation: pulse 1.6s var(--lf-ease) infinite alternate;
  }
  @keyframes pulse {
    from {
      opacity: 0.45;
    }
  }
  .public-page {
    view-transition-name: lf-page;
  }
</style>
