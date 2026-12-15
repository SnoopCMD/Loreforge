<script lang="ts">
  import { fade, fly } from "svelte/transition";
  import { pwa } from "../pwa.svelte";
  import Icon from "../ui/Icon.svelte";
  import { portal } from "../ui/portal";

  // Safari iOS n'a pas de bouton « Installer » : on montre le geste, en
  // pointant vers la barre d'outils où se trouve le bouton Partager.
  const close = () => (pwa.iosHelp = false);
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

{#if pwa.iosHelp}
  <div class="veil" use:portal transition:fade={{ duration: 160 }} onclick={close} role="presentation"></div>
  <div
    class="sheet"
    use:portal
    role="dialog"
    aria-modal="true"
    aria-labelledby="ios-help-title"
    transition:fly={{ y: 40, duration: 260 }}
  >
    <span class="grab" aria-hidden="true"></span>
    <h2 id="ios-help-title">Installer Loreforge</h2>
    <p class="lead">Ajoutez l'app à votre écran d'accueil : elle s'ouvrira en plein écran, comme une application.</p>
    <ol>
      <li>
        <span class="step"><Icon name="share" size={22} /></span>
        <span>Touchez <strong>Partager</strong> dans la barre de Safari.</span>
      </li>
      <li>
        <span class="step"><Icon name="plus" size={22} /></span>
        <span>Choisissez <strong>Sur l'écran d'accueil</strong> (faites défiler si besoin).</span>
      </li>
      <li>
        <span class="step"><Icon name="check" size={22} /></span>
        <span>Validez avec <strong>Ajouter</strong>.</span>
      </li>
    </ol>
    <button class="ok" type="button" onclick={close}>Compris</button>
  </div>
{/if}

<style>
  .veil {
    position: fixed;
    inset: 0;
    z-index: 900;
    background: rgb(23 21 18 / 0.45);
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 901;
    display: grid;
    gap: var(--lf-space-4);
    max-width: 520px;
    margin: 0 auto;
    padding: var(--lf-space-3) var(--lf-space-6) calc(var(--lf-space-6) + env(safe-area-inset-bottom));
    border-radius: var(--lf-radius-xl) var(--lf-radius-xl) 0 0;
    background: var(--lf-surface-raised);
    box-shadow: var(--lf-shadow-lg);
  }
  .grab {
    justify-self: center;
    width: 40px;
    height: 4px;
    border-radius: 2px;
    background: var(--lf-border-strong);
  }
  h2 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-xl);
    text-transform: uppercase;
    line-height: 1.1;
  }
  .lead {
    color: var(--lf-text-dim);
  }
  ol {
    display: grid;
    gap: var(--lf-space-3);
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 44px 1fr;
    align-items: center;
    gap: var(--lf-space-3);
  }
  .step {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--lf-radius-lg);
    background: var(--lf-live-soft);
    color: var(--lf-live);
  }
  .ok {
    min-height: 48px;
    border: 0;
    border-radius: var(--lf-radius-md);
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    font-family: var(--lf-font-label);
    font-size: 1.1rem;
    font-weight: 700;
    cursor: pointer;
  }
</style>
