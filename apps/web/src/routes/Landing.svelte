<script lang="ts">
  import { DEMO_PALETTES, styleFromVars, universeThemeVars } from "../lib/theme/universe";
  import Button from "../lib/ui/Button.svelte";
  import CoverArt from "../lib/ui/CoverArt.svelte";
  import Diamond from "../lib/ui/Diamond.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Logo from "../lib/ui/Logo.svelte";
  import RichnessRing from "../lib/ui/RichnessRing.svelte";

  // Page publique. Ton éditorial et neutre de genre : on vend la boucle
  // auteur ↔ partie, pas une esthétique d'univers.
  const steps = [
    {
      n: "01",
      title: "Forger",
      text: "Importez la bible de votre univers — Markdown, Notion, PDF ou Word — ou écrivez-la ici, section par section.",
    },
    {
      n: "02",
      title: "Mesurer",
      text: "Cinq axes de richesse révèlent ce que votre monde dit déjà, et les zones floues qu'il laisse encore ouvertes.",
    },
    {
      n: "03",
      title: "Jouer",
      text: "Un Maître de Jeu fidèle à votre canon vous fait vivre l'univers, seul ou à plusieurs, dés lancés côté serveur.",
    },
    {
      n: "04",
      title: "Canoniser",
      text: "Ce que la partie a inventé revient vers la bible. Vous tranchez : chaque session enrichit le monde.",
    },
  ];

  const scopes = DEMO_PALETTES.map((p) => ({ name: p.name, style: styleFromVars(universeThemeVars(p)) }));
</script>

<div class="landing">
  <header class="top">
    <Logo />
    <span class="sep" aria-hidden="true"></span>
    <nav aria-label="Sections">
      <a href="#cycle" onclick={(e) => (e.preventDefault(), document.getElementById("cycle")?.scrollIntoView({ behavior: "smooth" }))}>Le cycle</a>
      <a href="#univers" onclick={(e) => (e.preventDefault(), document.getElementById("univers")?.scrollIntoView({ behavior: "smooth" }))}>Univers</a>
    </nav>
    <div class="top-actions">
      <Button variant="ghost" size="sm" href="#/connexion">Se connecter</Button>
      <Button size="sm" href="#/connexion">Commencer</Button>
    </div>
  </header>

  <section class="hero">
    <div class="pitch">
      <Eyebrow text="Jeu de rôle narré, sur vos propres mondes" />
      <h1>Écrivez un monde.<br /><em>Puis jouez-y.</em></h1>
      <p class="lede">
        Loreforge transforme la bible de votre univers en parties jouables. Le Maître de Jeu
        respecte votre canon, improvise dans ses silences — et vous rapporte ce qu'il a inventé.
      </p>
      <div class="cta">
        <Button size="lg" href="#/connexion">Forger mon premier univers <Icon name="arrow" size={18} /></Button>
      </div>
      <p class="fine">Gratuit pendant la bêta · Vos textes restent les vôtres</p>
    </div>

    <div class="visual" aria-hidden="true">
      <div class="sheet-card">
        <div class="cover"><CoverArt seed="loreforge-hero-7" tone="ink" /></div>
        <div class="sheet-body">
          <p class="kicker">Bible · 42 sections</p>
          <p class="sheet-title">Les Marches grises</p>
        </div>
      </div>
      <div class="float f1">
        <RichnessRing value={7} size={40} />
        <div>
          <p class="f-label">Indice de richesse</p>
          <p class="f-value">Cosmologie forte · géographie floue</p>
        </div>
      </div>
      <div class="float f2">
        <p class="f-label"><Diamond size={7} /> Zone floue · géographie</p>
        <p class="f-quote">« Que trouve-t-on au-delà des Marches grises ? »</p>
      </div>
      <div class="float f3">
        <span class="die">6</span>
        <div>
          <p class="f-label">Jet · difficulté normale</p>
          <p class="f-value strong">Réussite critique</p>
        </div>
      </div>
    </div>
  </section>

  <section class="cycle" id="cycle">
    <Eyebrow text="Le cycle" />
    <h2>Une boucle entre l'écriture et la table.</h2>
    <ol class="steps">
      {#each steps as step, i (step.n)}
        <li style="--i: {i}">
          <span class="num">{step.n}</span>
          <h3>{step.title}</h3>
          <p>{step.text}</p>
        </li>
      {/each}
    </ol>
    <p class="loop"><Icon name="arrow" size={16} /> et le monde, plus riche, repart en partie.</p>
  </section>

  <section class="univers" id="univers">
    <div class="univers-head">
      <Eyebrow text="Un univers, son ambiance" tone="live" />
      <h2>L'application s'efface. Votre monde prend la place.</h2>
      <p>
        Hors partie, Loreforge reste une page claire et calme. En session, l'interface prend les
        couleurs de votre univers — tirées de vos propres références visuelles.
      </p>
    </div>
    <div class="scopes">
      {#each scopes as scope, i (scope.name)}
        <article class="scope" data-theme-scope="universe" style="{scope.style}; --i: {i}">
          <p class="scope-name">{scope.name}</p>
          <p class="scope-text">
            La porte cède dans un souffle de poussière. Au-delà, un escalier descend vers une lueur
            qui n'a rien d'une torche.
          </p>
          <div class="scope-choices">
            <span class="choice">Descendre</span>
            <span class="choice">Écouter d'abord</span>
          </div>
        </article>
      {/each}
    </div>
  </section>

  <section class="band">
    <h2>Votre monde attend ses premiers joueurs.</h2>
    <Button size="lg" href="#/connexion">Commencer</Button>
  </section>

  <footer class="foot">
    <Logo size={22} />
    <p>Fait pour les auteurs qui veulent voir leurs mondes vivre.</p>
  </footer>
</div>

<style>
  .landing {
    view-transition-name: lf-page;
    max-width: 1240px;
    margin: 0 auto;
    padding: 0 var(--lf-space-6);
  }

  /* ── En-tête ── */
  .top {
    display: flex;
    align-items: center;
    gap: var(--lf-space-6);
    padding: var(--lf-space-5) 0;
  }
  .sep {
    width: 2px;
    height: 1.6rem;
    background: var(--lf-accent);
  }
  nav {
    display: flex;
    gap: var(--lf-space-8);
    font-family: var(--lf-font-label);
    font-size: 1.1rem;
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  nav a {
    color: var(--lf-text);
    text-decoration: none;
  }
  nav a:hover {
    color: var(--lf-accent);
  }
  .top-actions {
    margin-left: auto;
    display: flex;
    gap: var(--lf-space-2);
  }

  /* ── Hero ── */
  .hero {
    display: grid;
    grid-template-columns: 1.05fr 1fr;
    gap: var(--lf-space-12);
    align-items: center;
    padding: var(--lf-space-16) 0 var(--lf-space-24);
  }
  .pitch > :global(*) {
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) both;
  }
  h1 {
    margin-top: var(--lf-space-5);
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-hero);
    line-height: 0.92;
    letter-spacing: -0.005em;
    text-transform: uppercase;
    animation-delay: 60ms !important;
  }
  h1 em {
    font-style: normal;
    white-space: nowrap;
    color: var(--lf-accent);
  }
  .lede {
    max-width: 34rem;
    margin-top: var(--lf-space-6);
    font-family: var(--lf-font-story);
    font-size: 1.3rem;
    line-height: 1.5;
    color: var(--lf-text-dim);
    animation-delay: 120ms !important;
  }
  .cta {
    margin-top: var(--lf-space-8);
    animation-delay: 180ms !important;
  }
  .fine {
    margin-top: var(--lf-space-4);
    font-size: var(--lf-text-xs);
    color: var(--lf-text-faint);
    animation-delay: 220ms !important;
  }

  .visual {
    position: relative;
    min-height: 460px;
  }
  .sheet-card {
    position: absolute;
    inset: 30px 40px 40px 30px;
    overflow: hidden;
    background: var(--lf-ink);
    color: var(--lf-on-ink);
    border-radius: var(--lf-radius-xl);
    box-shadow: var(--lf-shadow-lg);
    transform: rotate(-1.5deg);
    animation: card-in 900ms var(--lf-ease-out) both;
  }
  .cover {
    height: 72%;
    border-bottom: 1px solid var(--lf-ink-line);
  }
  .sheet-body {
    padding: var(--lf-space-4) var(--lf-space-6);
  }
  .kicker {
    font-family: var(--lf-font-label);
    font-weight: 600;
    font-size: 0.95rem;
    color: var(--lf-on-ink-dim);
  }
  .sheet-title {
    font-family: var(--lf-font-display);
    font-size: 2.4rem;
    line-height: 1.05;
  }
  .float {
    position: absolute;
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    max-width: 280px;
    padding: var(--lf-space-3) var(--lf-space-4);
    background: color-mix(in oklab, var(--lf-surface-raised), transparent 6%);
    backdrop-filter: blur(8px);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    box-shadow: var(--lf-shadow);
    animation:
      lf-rise 700ms var(--lf-ease-out) both,
      drift 7s ease-in-out infinite alternate;
  }
  .f1 {
    top: 0;
    right: 0;
    animation-delay: 300ms, 1s;
  }
  .f2 {
    left: -20px;
    top: 46%;
    display: block;
    animation-delay: 450ms, 0s;
  }
  .f3 {
    right: 10px;
    bottom: 0;
    animation-delay: 600ms, 2s;
  }
  .f-label {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    font-size: var(--lf-text-xs);
    color: var(--lf-text-faint);
  }
  .f-value {
    font-size: var(--lf-text-sm);
    font-weight: 500;
  }
  .f-value.strong {
    color: var(--lf-live);
  }
  .f-quote {
    margin-top: var(--lf-space-1);
    font-family: var(--lf-font-story);
    font-style: italic;
    font-size: 1.05rem;
  }
  .die {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: var(--lf-radius-md);
    background: var(--lf-live);
    color: #fff;
    font-family: var(--lf-font-mono);
    font-weight: 500;
    transform: rotate(-8deg);
  }
  @keyframes card-in {
    from {
      opacity: 0;
      transform: rotate(-4deg) translateY(30px) scale(0.97);
    }
  }
  @keyframes drift {
    to {
      translate: 0 -8px;
    }
  }

  /* ── Sections ── */
  section h2 {
    margin-top: var(--lf-space-3);
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-3xl);
    line-height: 1;
    max-width: 22ch;
  }
  /* Bandeau d'encre pleine largeur (« From Shape to Story »). */
  .cycle {
    margin-inline: calc(50% - 50vw);
    padding: var(--lf-space-16) 0;
    background: var(--lf-ink);
    color: var(--lf-on-ink);
  }
  .cycle > :global(*) {
    max-width: 1240px;
    margin-inline: auto;
    padding-inline: var(--lf-space-6);
  }
  .cycle :global(.eyebrow) {
    display: flex;
    color: var(--lf-on-ink);
  }
  .steps {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: var(--lf-space-8);
    margin-top: var(--lf-space-12);
    padding: 0;
    list-style: none;
    counter-reset: step;
  }
  .steps li {
    position: relative;
    padding-top: var(--lf-space-6);
    border-top: 1px solid var(--lf-ink-line);
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) both;
    animation-delay: calc(var(--i) * 90ms);
    animation-timeline: view();
    animation-range: entry 0% entry 60%;
  }
  .num {
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1.5rem;
    color: #d6603f;
  }
  .steps h3 {
    margin: var(--lf-space-1) 0 var(--lf-space-3);
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: 2.2rem;
    line-height: 1;
  }
  .steps p {
    font-family: var(--lf-font-story);
    font-size: 1.08rem;
    color: var(--lf-on-ink-dim);
  }
  .loop {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-8);
    font-family: var(--lf-font-story);
    font-style: italic;
    color: var(--lf-on-ink-dim);
  }
  .steps {
    padding-inline: var(--lf-space-6) !important;
  }

  .univers {
    padding: var(--lf-space-16) 0;
  }
  .univers-head p {
    max-width: 40rem;
    margin-top: var(--lf-space-4);
    font-family: var(--lf-font-story);
    font-size: 1.15rem;
    color: var(--lf-text-dim);
  }
  .scopes {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--lf-space-5);
    margin-top: var(--lf-space-10);
  }
  .scope {
    padding: var(--lf-space-6);
    background: var(--lf-bg);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-xl);
    box-shadow: var(--lf-shadow);
    transition: transform var(--lf-dur) var(--lf-ease-out);
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) both;
    animation-delay: calc(var(--i) * 90ms);
    animation-timeline: view();
    animation-range: entry 0% entry 60%;
  }
  .scope:hover {
    transform: translateY(-4px);
  }
  .scope-name {
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--lf-accent);
  }
  .scope-text {
    margin-top: var(--lf-space-4);
    font-family: var(--lf-font-story);
    font-size: 1.12rem;
    line-height: 1.6;
  }
  .scope-choices {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-5);
  }
  .choice {
    padding: var(--lf-space-2) var(--lf-space-3);
    border: 1px solid var(--lf-border-strong);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    font-size: var(--lf-text-sm);
  }
  .choice:first-child {
    border-color: var(--lf-accent);
    box-shadow: inset 0 0 0 1px var(--lf-accent-soft);
  }

  .band {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-8);
    margin: var(--lf-space-8) 0;
    padding: var(--lf-space-12);
    background: var(--lf-text);
    color: var(--lf-bg);
    border-radius: var(--lf-radius-xl);
  }
  .band h2 {
    margin: 0;
    font-size: clamp(2rem, 4vw, 3.25rem);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-4);
    padding: var(--lf-space-8) 0 var(--lf-space-12);
    font-size: var(--lf-text-sm);
    color: var(--lf-text-faint);
  }

  @media (max-width: 960px) {
    .hero {
      grid-template-columns: 1fr;
      padding-top: var(--lf-space-8);
    }
    .visual {
      min-height: 400px;
    }
    .steps {
      grid-template-columns: repeat(2, 1fr);
    }
    .scopes {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: 600px) {
    .landing {
      padding: 0 var(--lf-space-4);
    }
    nav,
    .sep,
    .top-actions > :global(:first-child) {
      display: none;
    }
    .steps {
      grid-template-columns: 1fr;
    }
    .visual {
      min-height: 360px;
    }
    .sheet-card {
      inset: 40px 10px 50px 10px;
    }
    .f2 {
      left: 0;
    }
    .band {
      padding: var(--lf-space-8);
    }
  }
</style>
