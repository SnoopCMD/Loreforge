<script lang="ts">
  import type { Snippet } from "svelte";
  import { go, route } from "../router.svelte";
  import { auth, displayName, signOut } from "../session.svelte";
  import Icon, { type IconName } from "../ui/Icon.svelte";
  import Logo from "../ui/Logo.svelte";

  // Coque des écrans connectés : rail d'icônes à gauche (bas d'écran sur
  // mobile), et la page posée comme une feuille sur le papier. Seule la
  // feuille porte la transition d'écran : le rail reste immobile.
  let { children }: { children: Snippet } = $props();

  interface NavItem {
    label: string;
    icon: IconName;
    path?: string;
    href?: string;
  }
  const items: NavItem[] = [
    { label: "Accueil", icon: "home", path: "/" },
    { label: "Bibliothèque", icon: "library", path: "/bibliotheque" },
    { label: "Jouer", icon: "play", path: "/parties" },
  ];

  const initial = $derived(auth.user ? displayName(auth.user).charAt(0) : "·");

  async function onSignOut() {
    await signOut();
    go("/");
  }
</script>

<div class="shell">
  <nav class="rail" aria-label="Navigation principale">
    <a class="brand" href="#/" aria-label="Loreforge — accueil"><Logo wordmark={false} inverted /></a>
    <ul>
      {#each items as item (item.label)}
        <li>
          <a
            class="nav"
            class:active={item.path !== undefined &&
              (route.path === item.path ||
                (item.path === "/bibliotheque" && route.path.startsWith("/univers/") && !/\/jouer(\/|$)/.test(route.path)) ||
                (item.path === "/parties" && (route.path.startsWith("/parties/") || /^\/univers\/[^/]+\/jouer(\/|$)/.test(route.path))))}
            href={item.path !== undefined ? `#${item.path}` : item.href}
            aria-current={item.path === route.path ? "page" : undefined}
          >
            <Icon name={item.icon} />
            <span class="label">{item.label}</span>
          </a>
        </li>
      {/each}
    </ul>
    <div class="foot">
      <a class="nav" class:active={route.path === "/design"} href="#/design">
        <Icon name="palette" />
        <span class="label">Design</span>
      </a>
      <button class="nav avatar" onclick={onSignOut} title="Se déconnecter">
        <span class="initial" aria-hidden="true">{initial}</span>
        <span class="label">Sortir</span>
      </button>
    </div>
  </nav>

  <main class="sheet">
    {@render children()}
  </main>
</div>

<style>
  /* Le rail est une bande d'encre ; la page est une feuille posée dessus. */
  .shell {
    display: grid;
    grid-template-columns: 84px 1fr;
    min-height: 100dvh;
    background: var(--lf-ink);
  }
  .rail {
    position: sticky;
    top: 0;
    height: 100dvh;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--lf-space-6);
    padding: var(--lf-space-5) 0;
  }
  ul {
    display: grid;
    gap: var(--lf-space-2);
    padding: 0;
    list-style: none;
  }
  .foot {
    margin-top: auto;
    display: grid;
    gap: var(--lf-space-2);
    justify-items: center;
  }
  .nav {
    position: relative;
    display: grid;
    place-items: center;
    gap: 3px;
    width: 68px;
    padding: var(--lf-space-2) 0;
    border: 0;
    border-radius: var(--lf-radius-md);
    background: none;
    color: var(--lf-on-ink-dim);
    text-decoration: none;
    cursor: pointer;
    transition:
      background var(--lf-dur-fast) var(--lf-ease),
      color var(--lf-dur-fast) var(--lf-ease);
  }
  .nav:hover {
    background: var(--lf-ink-raised);
    color: var(--lf-on-ink);
  }
  .nav.active {
    background: var(--lf-ink-raised);
    color: var(--lf-on-ink);
  }
  .nav.active::before {
    content: "";
    position: absolute;
    left: -8px;
    top: 30%;
    bottom: 30%;
    width: 3px;
    border-radius: 2px;
    background: var(--lf-accent);
  }
  .label {
    font-family: var(--lf-font-label);
    font-size: 0.85rem;
    font-weight: 600;
    letter-spacing: 0.01em;
  }
  .initial {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    font-family: var(--lf-font-display);
    font-size: 1rem;
  }
  .sheet {
    view-transition-name: lf-page;
    margin: var(--lf-space-2) var(--lf-space-2) var(--lf-space-2) 0;
    min-height: calc(100dvh - 2 * var(--lf-space-2));
    background: var(--lf-bg) var(--lf-grain);
    border-radius: var(--lf-radius-xl);
    overflow: clip;
  }

  @media (max-width: 760px) {
    .shell {
      grid-template-columns: 1fr;
      padding-bottom: 72px;
    }
    .rail {
      position: fixed;
      top: auto;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 10;
      height: auto;
      flex-direction: row;
      justify-content: space-around;
      gap: 0;
      padding: var(--lf-space-2) var(--lf-space-2) calc(var(--lf-space-2) + env(safe-area-inset-bottom));
      background: color-mix(in oklab, var(--lf-ink), transparent 4%);
      backdrop-filter: blur(12px);
    }
    .brand {
      display: none;
    }
    ul,
    .foot {
      display: contents;
    }
    .nav.active::before {
      left: 30%;
      right: 30%;
      top: -9px;
      bottom: auto;
      width: auto;
      height: 3px;
    }
    .sheet {
      margin: 0;
      min-height: calc(100dvh - 72px);
      border: 0;
      border-radius: 0;
      box-shadow: none;
    }
  }
</style>
