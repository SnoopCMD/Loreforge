<script lang="ts">
  // Après un déploiement, un onglet resté ouvert garde l'ancienne interface :
  // on compare de temps en temps le script servi avec celui chargé, et on
  // propose de recharger (rien n'est perdu : tout est enregistré côté serveur).
  const current = () =>
    [...document.querySelectorAll<HTMLScriptElement>("script[type=module][src]")]
      .map((s) => new URL(s.src).pathname.split("/").pop())
      .find((n) => n?.startsWith("index-"));

  let stale = $state(false);

  async function check() {
    if (stale || document.hidden) return;
    const mine = current();
    if (!mine) return;
    try {
      const html = await fetch(`${location.pathname}?v=${Date.now()}`, { cache: "no-store" }).then((r) => r.text());
      const served = /assets\/(index-[\w-]+\.js)/.exec(html)?.[1];
      if (served && served !== mine) stale = true;
    } catch {
      /* hors ligne : on réessaiera */
    }
  }

  $effect(() => {
    const t = setInterval(check, 5 * 60_000);
    const onVis = () => void check();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  });
</script>

{#if stale}
  <div class="update" role="status">
    <span>Une nouvelle version de Loreforge est disponible.</span>
    <button type="button" onclick={() => location.reload()}>Recharger</button>
    <button type="button" class="later" aria-label="Plus tard" onclick={() => (stale = false)}>×</button>
  </div>
{/if}

<style>
  .update {
    position: fixed;
    left: 50%;
    bottom: var(--lf-space-4);
    transform: translateX(-50%);
    z-index: 1000;
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-2) var(--lf-space-3) var(--lf-space-2) var(--lf-space-4);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-text);
    color: var(--lf-surface);
    font-size: var(--lf-text-sm);
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.25);
  }
  @media (max-width: 760px) {
    .update {
      left: var(--lf-space-3);
      right: var(--lf-space-3);
      bottom: calc(76px + env(safe-area-inset-bottom));
      transform: none;
    }
    .update span {
      flex: 1;
    }
  }
  button {
    font: inherit;
    font-weight: 600;
    border: 0;
    border-radius: var(--lf-radius-md);
    padding: 4px 10px;
    background: var(--lf-accent);
    color: #fff;
    cursor: pointer;
  }
  .later {
    background: transparent;
    color: inherit;
    opacity: 0.7;
    font-size: 1.1em;
  }
</style>
