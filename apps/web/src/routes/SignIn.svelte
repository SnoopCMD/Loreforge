<script lang="ts">
  import { ApiError, login, register, sendMagicLink } from "../lib/api";
  import { go } from "../lib/router.svelte";
  import { refreshUser } from "../lib/session.svelte";
  import Button from "../lib/ui/Button.svelte";
  import CoverArt from "../lib/ui/CoverArt.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Logo from "../lib/ui/Logo.svelte";

  type Mode = "login" | "register" | "link";
  let mode = $state<Mode>("login");
  let email = $state("");
  let password = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let linkSent = $state<{ to: string; dev?: string } | null>(null);

  const titles: Record<Mode, string> = {
    login: "Bon retour à la forge.",
    register: "Ouvrez votre atelier.",
    link: "Connexion sans mot de passe.",
  };

  function switchMode(next: Mode) {
    mode = next;
    error = null;
    linkSent = null;
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = null;
    try {
      if (mode === "link") {
        const res = await sendMagicLink(email);
        linkSent = { to: email.trim(), dev: res.dev_link };
      } else {
        await (mode === "login" ? login(email, password) : register(email, password));
        await refreshUser();
        go("/");
      }
    } catch (err) {
      error = err instanceof ApiError ? err.message : "Une erreur est survenue.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="signin">
  <section class="form-side">
    <a class="back" href="#/"><Logo /></a>

    <div class="box">
      <h1>{titles[mode]}</h1>

      {#if mode !== "link"}
        <div class="switch" role="tablist" aria-label="Type d'accès">
          <button role="tab" aria-selected={mode === "login"} class:on={mode === "login"} onclick={() => switchMode("login")}>Connexion</button>
          <button role="tab" aria-selected={mode === "register"} class:on={mode === "register"} onclick={() => switchMode("register")}>Créer un compte</button>
          <span class="pill" class:right={mode === "register"} aria-hidden="true"></span>
        </div>
      {/if}

      {#if linkSent}
        <div class="sent" role="status">
          <Icon name="mail" size={22} />
          <div>
            <p class="sent-title">Lien envoyé à {linkSent.to}</p>
            <p class="sent-text">Ouvrez-le depuis cet appareil. Pensez à vérifier les indésirables.</p>
            {#if linkSent.dev}
              <a class="dev" href={linkSent.dev}>Ouvrir le lien (développement)</a>
            {/if}
          </div>
        </div>
      {:else}
        <form onsubmit={submit} novalidate>
          <Field label="Email" type="email" autocomplete="email" required bind:value={email} placeholder="vous@exemple.com" />
          {#if mode !== "link"}
            <Field
              label="Mot de passe"
              type="password"
              autocomplete={mode === "login" ? "current-password" : "new-password"}
              required
              minlength={8}
              bind:value={password}
              hint={mode === "register" ? "8 caractères minimum." : undefined}
            />
          {/if}
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <Button size="lg" type="submit" disabled={busy}>
            {#if busy}Un instant…{:else if mode === "login"}Se connecter{:else if mode === "register"}Créer mon compte{:else}Recevoir le lien{/if}
          </Button>
        </form>
      {/if}

      <p class="alt">
        {#if mode === "link"}
          <button class="link" onclick={() => switchMode("login")}>← Revenir au mot de passe</button>
        {:else}
          Mot de passe oublié ?
          <button class="link" onclick={() => switchMode("link")}>Recevoir un lien de connexion</button>
        {/if}
      </p>
    </div>
  </section>

  <aside class="art-side" aria-hidden="true">
    <div class="art"><CoverArt seed="signin-atelier-3" tone="ink" /></div>
    <blockquote>
      <p>« Un monde n'est jamais fini. Il attend seulement qu'on le parcoure. »</p>
    </blockquote>
  </aside>
</div>

<style>
  .signin {
    view-transition-name: lf-page;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    min-height: 100dvh;
  }
  .form-side {
    display: flex;
    flex-direction: column;
    padding: var(--lf-space-6) var(--lf-space-8);
  }
  .back {
    text-decoration: none;
  }
  .box {
    width: 100%;
    max-width: 400px;
    margin: auto;
    padding: var(--lf-space-12) 0;
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) both;
  }
  h1 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: clamp(2.4rem, 4vw, 3.2rem);
    line-height: 1;
    text-transform: uppercase;
    margin-bottom: var(--lf-space-8);
  }
  .switch {
    position: relative;
    display: grid;
    grid-template-columns: 1fr 1fr;
    padding: 4px;
    margin-bottom: var(--lf-space-6);
    background: var(--lf-surface-sunken);
    border-radius: var(--lf-radius-md);
  }
  .switch button {
    position: relative;
    z-index: 1;
    height: 2.25rem;
    border: 0;
    background: none;
    font-family: var(--lf-font-label);
    font-size: 1.05rem;
    font-weight: 600;
    color: var(--lf-text-dim);
    cursor: pointer;
    transition: color var(--lf-dur) var(--lf-ease);
  }
  .switch button.on {
    color: var(--lf-text);
  }
  .pill {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: 4px;
    width: calc(50% - 4px);
    background: var(--lf-surface-raised);
    border-radius: calc(var(--lf-radius-md) - 3px);
    box-shadow: var(--lf-shadow-sm);
    transition: transform var(--lf-dur) var(--lf-ease-out);
  }
  .pill.right {
    transform: translateX(100%);
  }
  form {
    display: grid;
    gap: var(--lf-space-4);
  }
  .error {
    padding: var(--lf-space-3) var(--lf-space-4);
    border-radius: var(--lf-radius-md);
    background: color-mix(in oklab, var(--lf-danger), transparent 90%);
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  .alt {
    margin-top: var(--lf-space-6);
    font-size: var(--lf-text-sm);
    color: var(--lf-text-faint);
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--lf-live);
    font-weight: 500;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  .sent {
    display: flex;
    gap: var(--lf-space-3);
    padding: var(--lf-space-5);
    background: var(--lf-live-soft);
    border-radius: var(--lf-radius-lg);
    color: var(--lf-live);
  }
  .sent-title {
    font-weight: 500;
    color: var(--lf-text);
  }
  .sent-text {
    margin-top: var(--lf-space-1);
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .dev {
    display: inline-block;
    margin-top: var(--lf-space-2);
    font-size: var(--lf-text-sm);
    color: var(--lf-live);
  }

  .art-side {
    position: relative;
    margin: var(--lf-space-3);
    overflow: hidden;
    border-radius: var(--lf-radius-xl);
    background: var(--lf-ink);
  }
  .art {
    position: absolute;
    inset: 0;
    animation: slow-pan 30s ease-in-out infinite alternate;
  }
  blockquote {
    position: absolute;
    left: var(--lf-space-8);
    right: var(--lf-space-8);
    bottom: var(--lf-space-8);
    padding: var(--lf-space-6);
    border-left: 3px solid var(--lf-accent);
    color: var(--lf-on-ink);
    font-family: var(--lf-font-display);
    font-size: clamp(1.8rem, 3vw, 2.6rem);
    line-height: 1.05;
    text-transform: uppercase;
  }
  @keyframes slow-pan {
    to {
      transform: scale(1.12) translate(-2%, 2%);
    }
  }

  @media (max-width: 860px) {
    .signin {
      grid-template-columns: 1fr;
    }
    .art-side {
      display: none;
    }
    .form-side {
      padding: var(--lf-space-5);
    }
  }
</style>
