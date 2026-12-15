<script lang="ts">
  import type { Snippet } from "svelte";
  import { go, route } from "../router.svelte";
  import { auth, displayName, signOut } from "../session.svelte";
  import Icon, { type IconName } from "../ui/Icon.svelte";
  import Logo from "../ui/Logo.svelte";
  import { install, installable } from "../pwa.svelte";
  import { fly } from "svelte/transition";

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

  // Menu du compte : installer l'app, design system, se déconnecter.
  let menuOpen = $state(false);
  async function onSignOut() {
    menuOpen = false;
    await signOut();
    go("/");
  }
  $effect(() => {
    void route.path;
    menuOpen = false;
  });

  // Clavier virtuel ouvert (champ en cours de saisie) : la barre du bas se
  // retire pour laisser la place au texte, au lieu de flotter sur le clavier.
  let keyboard = $state(false);
  $effect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const check = () => (keyboard = window.innerHeight - vv.height > 140);
    vv.addEventListener("resize", check);
    return () => vv.removeEventListener("resize", check);
  });
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && (menuOpen = false)} />

<div class="shell" class:keyboard>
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
      <a class="nav design" class:active={route.path === "/design"} href="#/design">
        <Icon name="palette" />
        <span class="label">Design</span>
      </a>
      <div class="account">
        <button
          class="nav avatar"
          class:active={menuOpen}
          onclick={() => (menuOpen = !menuOpen)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title="Compte"
        >
          <span class="initial" aria-hidden="true">{initial}</span>
          <span class="label">Compte</span>
        </button>
        {#if menuOpen}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div class="menu-veil" onclick={() => (menuOpen = false)}></div>
          <div class="menu" role="menu" transition:fly={{ y: 8, duration: 160 }}>
            {#if auth.user}
              <p class="who">
                <strong>{displayName(auth.user)}</strong>
                <span>{auth.user.email}</span>
              </p>
            {/if}
            {#if installable()}
              <button role="menuitem" onclick={() => { menuOpen = false; void install(); }}>
                <Icon name="download" size={18} /> Installer l'application
              </button>
            {/if}
            <a role="menuitem" href="#/design"><Icon name="palette" size={18} /> Design system</a>
            <button role="menuitem" class="out" onclick={onSignOut}><Icon name="logout" size={18} /> Se déconnecter</button>
          </div>
        {/if}
      </div>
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
    z-index: 2; /* le menu du compte passe au-dessus de la feuille */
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
  .account {
    position: relative;
  }
  .menu-veil {
    position: fixed;
    inset: 0;
    z-index: 20;
  }
  .menu {
    position: absolute;
    left: calc(100% + var(--lf-space-3));
    bottom: 0;
    z-index: 21;
    display: grid;
    min-width: 250px;
    padding: var(--lf-space-2);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface-raised);
    color: var(--lf-text);
    box-shadow: var(--lf-shadow-lg);
  }
  .who {
    display: grid;
    padding: var(--lf-space-2) var(--lf-space-3) var(--lf-space-3);
    margin-bottom: var(--lf-space-1);
    border-bottom: 1px solid var(--lf-border);
    line-height: 1.3;
  }
  .who span {
    overflow: hidden;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    text-overflow: ellipsis;
  }
  .menu [role="menuitem"] {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    min-height: 44px;
    padding: 0 var(--lf-space-3);
    border: 0;
    border-radius: var(--lf-radius-md);
    background: none;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }
  .menu [role="menuitem"]:hover {
    background: var(--lf-surface-sunken);
  }
  .menu .out {
    color: var(--lf-danger);
  }
  .sheet {
    view-transition-name: lf-page;
    min-width: 0;
    margin: var(--lf-space-2) var(--lf-space-2) var(--lf-space-2) 0;
    min-height: calc(100dvh - 2 * var(--lf-space-2));
    background: var(--lf-bg) var(--lf-grain);
    border-radius: var(--lf-radius-xl);
    overflow: clip;
  }

  @media (max-width: 760px) {
    .shell {
      grid-template-columns: minmax(0, 1fr);
      padding-bottom: calc(64px + env(safe-area-inset-bottom));
    }
    .rail {
      position: fixed;
      top: auto;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 25;
      height: auto;
      flex-direction: row;
      justify-content: space-around;
      gap: 0;
      padding: 6px max(var(--lf-space-2), env(safe-area-inset-right)) calc(6px + env(safe-area-inset-bottom))
        max(var(--lf-space-2), env(safe-area-inset-left));
      background: color-mix(in oklab, var(--lf-ink), transparent 4%);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      transition: transform var(--lf-dur) var(--lf-ease);
    }
    .keyboard {
      padding-bottom: 0;
    }
    .keyboard .rail {
      transform: translateY(110%);
    }
    .brand,
    .design {
      display: none;
    }
    ul,
    .foot {
      display: contents;
    }
    li,
    .account {
      flex: 1;
      display: flex;
      justify-content: center;
    }
    .nav {
      width: 100%;
      max-width: 96px;
      min-height: 52px;
      padding: 4px 0;
      -webkit-tap-highlight-color: transparent;
    }
    .nav:hover {
      background: none;
    }
    .nav.active {
      background: none;
      color: var(--lf-on-ink);
    }
    .nav.active::before {
      left: 32%;
      right: 32%;
      top: -6px;
      bottom: auto;
      width: auto;
      height: 3px;
    }
    .label {
      font-size: 0.8rem;
    }
    .initial {
      width: 24px;
      height: 24px;
      font-size: 0.85rem;
    }
    .menu {
      position: fixed;
      left: var(--lf-space-3);
      right: var(--lf-space-3);
      bottom: calc(72px + env(safe-area-inset-bottom));
      min-width: 0;
    }
    .menu-veil {
      background: rgb(23 21 18 / 0.35);
    }
    .sheet {
      margin: 0;
      min-height: calc(100dvh - 64px - env(safe-area-inset-bottom));
      border: 0;
      border-radius: 0;
      box-shadow: none;
    }
  }
</style>
