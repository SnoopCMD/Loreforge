<script lang="ts">
  import { listBibles, listSessions, type BibleCard, type SessionCard } from "../lib/api";
  import { greeting, relativeTime, SESSION_STATUS } from "../lib/format";
  import { legacy } from "../lib/router.svelte";
  import { auth, displayName } from "../lib/session.svelte";
  import Button from "../lib/ui/Button.svelte";
  import CoverArt from "../lib/ui/CoverArt.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Icon, { type IconName } from "../lib/ui/Icon.svelte";
  import StatusChip from "../lib/ui/StatusChip.svelte";
  import UniverseCard from "../lib/ui/UniverseCard.svelte";

  // Accueil connecté : reprendre, lancer, retrouver. Les écrans de partie
  // restent sur l'interface actuelle jusqu'à R3 (liens `legacy`).
  let bibles = $state<BibleCard[] | null>(null);
  let sessions = $state<SessionCard[] | null>(null);
  let failed = $state(false);

  Promise.all([listBibles(), listSessions()])
    .then(([b, s]) => {
      bibles = b;
      sessions = s;
    })
    .catch(() => {
      failed = true;
      bibles ??= [];
      sessions ??= [];
    });

  const ongoing = $derived(sessions?.find((s) => s.status !== "finished") ?? null);
  const recentSessions = $derived((sessions ?? []).filter((s) => s.id !== ongoing?.id).slice(0, 5));

  function sessionHref(s: SessionCard): string {
    // Parties solo : le nouvel écran de scène. Les tables restent dans
    // l'interface actuelle (lobby, invitations, tour simultané).
    if (s.mode !== "table") return `#/partie/${s.id}`;
    if (s.status === "lobby") return legacy(`/session/${s.id}/lobby`);
    if (s.status === "setup") return legacy(`/session/${s.id}/setup`);
    if (s.status === "finished") return legacy(`/session/${s.id}/end`);
    return legacy(`/session/${s.id}`);
  }

  const actions: Array<{ icon: IconName; title: string; text: string; href: string }> = [
    { icon: "play", title: "Nouvelle partie", text: "Choisir un monde et partir.", href: "#/bibliotheque" },
    { icon: "upload", title: "Importer une bible", text: "Markdown, Notion, PDF, Word.", href: "#/bibliotheque" },
    { icon: "users", title: "Rejoindre une table", text: "Avec un code d'invitation.", href: legacy("/join") },
  ];

  const today = new Intl.DateTimeFormat("fr", { weekday: "long", day: "numeric", month: "long" }).format(
    new Date(),
  );
</script>

<div class="home">
  <header class="hello">
    <Eyebrow text={today} tone="dim" />
    <h1>{greeting()}, {auth.user ? displayName(auth.user) : ""}.</h1>
  </header>

  {#if failed}
    <p class="failed">Impossible de charger vos données pour le moment.</p>
  {/if}

  <section class="top">
    {#if sessions === null}
      <div class="resume skeleton" aria-hidden="true"></div>
    {:else if ongoing}
      <a class="resume" href={sessionHref(ongoing)}>
        <div class="resume-art"><CoverArt seed={ongoing.bible_id} tone="ink" /></div>
        <div class="resume-body">
          <Eyebrow text="Reprendre" />
          <h2>{ongoing.bible_title}</h2>
          <p class="resume-meta">
            {#if ongoing.character_name}{ongoing.character_name} · {/if}
            {#if ongoing.trame}<span class="trame">« {ongoing.trame} »</span>{:else}Trame libre{/if}
          </p>
          <div class="resume-foot">
            <StatusChip label={SESSION_STATUS[ongoing.status] ?? ongoing.status} tone="live" />
            <span class="go">Continuer <Icon name="arrow" size={18} /></span>
          </div>
        </div>
      </a>
    {:else}
      <div class="resume empty">
        <div class="resume-body">
          <Eyebrow text="Première partie" />
          <h2>Aucune partie en cours.</h2>
          <p class="resume-meta">Choisissez un monde de votre bibliothèque et lancez une session.</p>
          <div class="resume-foot">
            <Button href="#/bibliotheque">Lancer une partie</Button>
          </div>
        </div>
      </div>
    {/if}

    <ul class="actions">
      {#each actions as a, i (a.title)}
        <li style="--i: {i}">
          <a class="action" href={a.href}>
            <span class="icon"><Icon name={a.icon} /></span>
            <span>
              <span class="a-title">{a.title}</span>
              <span class="a-text">{a.text}</span>
            </span>
          </a>
        </li>
      {/each}
    </ul>
  </section>

  <section class="block">
    <div class="block-head">
      <h2>Vos univers</h2>
      <a class="more" href="#/bibliotheque">Toute la bibliothèque <Icon name="arrow" size={16} /></a>
    </div>
    {#if bibles === null}
      <div class="grid">
        {#each [0, 1, 2] as i (i)}<div class="card-skeleton skeleton" aria-hidden="true"></div>{/each}
      </div>
    {:else if bibles.length === 0}
      <p class="none">Votre bibliothèque est vide. <a href="#/bibliotheque">Importez une première bible</a>.</p>
    {:else}
      <div class="grid">
        {#each bibles.slice(0, 3) as bible, i (bible.id)}
          <div class="rise" style="--i: {i}">
            <UniverseCard {bible} href={`#/univers/${bible.id}`} />
          </div>
        {/each}
      </div>
    {/if}
  </section>

  {#if recentSessions.length > 0}
    <section class="block">
      <div class="block-head"><h2>Parties récentes</h2></div>
      <ul class="sessions">
        {#each recentSessions as s (s.id)}
          <li>
            <a class="session" href={sessionHref(s)}>
              <span class="s-title">{s.bible_title}</span>
              <span class="s-who">{s.character_name ?? (s.role === "host" ? "Hôte" : "Joueur")}</span>
              <StatusChip label={SESSION_STATUS[s.status] ?? s.status} tone={s.status === "finished" ? "dim" : "live"} />
              <span class="s-when">{relativeTime(s.finished_at ?? s.created_at)}</span>
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  .home {
    max-width: 1120px;
    margin: 0 auto;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-16);
  }
  .hello h1 {
    margin-top: var(--lf-space-3);
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-3xl);
    line-height: 1;
    letter-spacing: -0.015em;
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) both;
  }
  .hello :global(.eyebrow) {
    text-transform: capitalize;
  }
  .failed {
    margin-top: var(--lf-space-4);
    color: var(--lf-danger);
  }

  .top {
    display: grid;
    grid-template-columns: 1.6fr 1fr;
    gap: var(--lf-space-5);
    margin-top: var(--lf-space-10);
  }
  .resume {
    position: relative;
    display: grid;
    grid-template-columns: 1fr 1.1fr;
    min-height: 260px;
    overflow: hidden;
    /* Bloc d'encre : la partie en cours est ce qui compte le plus. */
    background: var(--lf-ink);
    color: var(--lf-on-ink);
    border-radius: var(--lf-radius-xl);
    box-shadow: var(--lf-shadow-lg);
    text-decoration: none;
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) 80ms both;
    transition: transform var(--lf-dur) var(--lf-ease-out);
  }
  a.resume:hover {
    transform: translateY(-3px);
  }
  .resume.empty {
    grid-template-columns: 1fr;
  }
  .resume :global(.eyebrow) {
    color: var(--lf-on-ink);
  }
  .resume-art {
    border-right: 1px solid var(--lf-ink-line);
  }
  .resume-art :global(svg) {
    height: 100%;
  }
  .resume-body {
    display: flex;
    flex-direction: column;
    padding: var(--lf-space-8);
  }
  .resume-body h2 {
    margin-top: var(--lf-space-3);
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: clamp(2.2rem, 4vw, 3.2rem);
    line-height: 1;
    text-transform: uppercase;
  }
  .resume-meta {
    margin-top: var(--lf-space-3);
    font-family: var(--lf-font-story);
    font-size: 1.1rem;
    color: var(--lf-on-ink-dim);
  }
  .trame {
    font-style: italic;
  }
  .resume-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--lf-space-3);
    margin-top: auto;
    padding-top: var(--lf-space-6);
  }
  .go {
    display: inline-flex;
    align-items: center;
    gap: var(--lf-space-2);
    font-family: var(--lf-font-label);
    font-size: 1.15rem;
    font-weight: 600;
    color: #e0704f;
    transition: gap var(--lf-dur) var(--lf-ease-out);
  }
  a.resume:hover .go {
    gap: var(--lf-space-3);
  }

  .actions {
    display: grid;
    gap: var(--lf-space-3);
    padding: 0;
    list-style: none;
  }
  .actions li {
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) both;
    animation-delay: calc(140ms + var(--i) * 70ms);
  }
  .action {
    display: flex;
    align-items: center;
    gap: var(--lf-space-4);
    height: 100%;
    padding: var(--lf-space-4) var(--lf-space-5);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    text-decoration: none;
    transition:
      border-color var(--lf-dur-fast) var(--lf-ease),
      transform var(--lf-dur) var(--lf-ease-out);
  }
  .action:hover {
    border-color: var(--lf-border-strong);
    transform: translateX(3px);
  }
  .icon {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    flex: none;
    border-radius: var(--lf-radius-md);
    background: var(--lf-accent-soft);
    color: var(--lf-accent);
  }
  .a-title {
    display: block;
    font-family: var(--lf-font-label);
    font-size: 1.2rem;
    font-weight: 700;
    line-height: 1.15;
  }
  .a-text {
    display: block;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-faint);
  }

  .block {
    margin-top: var(--lf-space-16);
  }
  .block-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--lf-space-4);
    margin-bottom: var(--lf-space-5);
  }
  .block-head h2 {
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-2xl);
  }
  .more {
    display: inline-flex;
    align-items: center;
    gap: var(--lf-space-1);
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
    text-decoration: none;
  }
  .more:hover {
    color: var(--lf-accent);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: var(--lf-space-5);
  }
  .rise {
    animation: lf-rise var(--lf-dur-slow) var(--lf-ease-out) both;
    animation-delay: calc(var(--i) * 70ms);
  }
  .none {
    color: var(--lf-text-dim);
  }
  .none a {
    color: var(--lf-accent);
  }

  .sessions {
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--lf-border);
  }
  .session {
    display: grid;
    grid-template-columns: 1.4fr 1fr auto 8rem;
    align-items: center;
    gap: var(--lf-space-4);
    padding: var(--lf-space-4) var(--lf-space-2);
    border-bottom: 1px solid var(--lf-border);
    text-decoration: none;
    transition: background var(--lf-dur-fast) var(--lf-ease);
  }
  .session:hover {
    background: var(--lf-surface-sunken);
  }
  .s-title {
    font-family: var(--lf-font-label);
    font-size: 1.15rem;
    font-weight: 700;
  }
  .s-who,
  .s-when {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-faint);
  }
  .s-when {
    text-align: right;
  }

  .skeleton {
    background: linear-gradient(
      100deg,
      var(--lf-surface-sunken) 30%,
      var(--lf-surface-raised) 50%,
      var(--lf-surface-sunken) 70%
    );
    background-size: 300% 100%;
    animation: shimmer 1.4s linear infinite;
    border-radius: var(--lf-radius-xl);
  }
  .card-skeleton {
    height: 280px;
    border-radius: var(--lf-radius-lg);
  }
  @keyframes shimmer {
    to {
      background-position: -150% 0;
    }
  }

  @media (max-width: 900px) {
    .top {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: 600px) {
    .home {
      padding: var(--lf-space-6) var(--lf-space-4) var(--lf-space-12);
    }
    .resume {
      grid-template-columns: 1fr;
    }
    .resume-art {
      height: 140px;
      border-right: 0;
      border-bottom: 1px solid var(--lf-ink-line);
    }
    .resume-body {
      padding: var(--lf-space-6);
    }
    .session {
      grid-template-columns: 1fr auto;
    }
    .s-who,
    .s-when {
      display: none;
    }
  }
</style>
