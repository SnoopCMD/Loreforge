<script lang="ts">
  import { slide } from "svelte/transition";
  import { dismissInstall, install, installable, pwa } from "../pwa.svelte";
  import Icon from "../ui/Icon.svelte";

  // Invitation discrète de l'accueil : installer l'app sur le téléphone.
  // Disparaît une fois installée, ou écartée (mémorisé sur l'appareil).
  const show = $derived(installable() && !pwa.dismissed);
</script>

{#if show}
  <aside class="install" transition:slide={{ duration: 220 }} aria-label="Installer l'application">
    <span class="glyph" aria-hidden="true"><Icon name="phone" size={22} /></span>
    <div class="text">
      <p class="title">Loreforge sur votre écran d'accueil</p>
      <p class="sub">En plein écran, ouverte en un geste, lisible même hors ligne.</p>
    </div>
    <div class="acts">
      <button type="button" class="go" onclick={install}><Icon name="download" size={16} /> Installer</button>
      <button type="button" class="later" onclick={dismissInstall} aria-label="Ne plus proposer"><Icon name="close" size={16} /></button>
    </div>
  </aside>
{/if}

<style>
  .install {
    margin-top: var(--lf-space-6);
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: var(--lf-space-4);
    padding: var(--lf-space-4) var(--lf-space-5);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-xl);
    background: var(--lf-surface-raised);
    box-shadow: var(--lf-shadow-sm);
  }
  .glyph {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--lf-radius-lg);
    background: var(--lf-ink);
    color: var(--lf-on-ink);
  }
  .title {
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1.15rem;
    line-height: 1.2;
  }
  .sub {
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--lf-space-1);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 40px;
    border: 0;
    border-radius: var(--lf-radius-md);
    cursor: pointer;
  }
  .go {
    padding: 0 var(--lf-space-4);
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1.02rem;
  }
  .later {
    justify-content: center;
    width: 40px;
    background: none;
    color: var(--lf-text-faint);
  }
  @media (max-width: 600px) {
    .install {
      grid-template-columns: auto 1fr;
      padding: var(--lf-space-4);
    }
    .acts {
      grid-column: 1 / -1;
    }
    .go {
      flex: 1;
      justify-content: center;
      min-height: 44px;
    }
  }
</style>
