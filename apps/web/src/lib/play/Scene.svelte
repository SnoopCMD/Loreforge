<script lang="ts">
  import { tick } from "svelte";
  import { fade, fly } from "svelte/transition";
  import Icon from "../ui/Icon.svelte";
  import Dice from "./Dice.svelte";
  import type { Game } from "./game.svelte";
  import { BONUS_LABEL, DIFFICULTY_LABEL, poolSize, STANCE_LABEL, THRESHOLD } from "./rules";
  import { narrationHtml } from "./text";

  // Écran de scène (R3) : le décor du lieu courant, les PNJ présents, le récit
  // en panneau de lecture, et ce que le joueur peut faire — options, éléments
  // cliquables, action libre, jet de dés.
  let { game, title, onfinish }: { game: Game; title: string; onfinish: () => void } = $props();

  const scene = $derived(game.scene);
  const locationEntry = $derived(game.entry(scene?.refs?.location?.id));
  const backdrop = $derived(locationEntry?.image_url ?? null);
  // Un PNJ à qui parler se touche sur son portrait (hotspot « talk ») : pas
  // une option de plus dans la liste.
  const cast = $derived(
    (scene?.refs?.present ?? scene?.present.map((name) => ({ name, id: null, kind: null })) ?? []).map((ref) => ({
      ...ref,
      entry: game.entry(ref.id),
      talk: scene?.hotspots.find((h) => h.kind === "talk" && h.target?.trim().toLowerCase() === ref.name.trim().toLowerCase()) ?? null,
    })),
  );
  const options = $derived(scene?.choices.flatMap((g) => g.options) ?? []);
  const roll = $derived(game.pendingRoll);
  const canAct = $derived(!game.busy && !roll && !game.rolling);


  // Initiales : « Maëlle Varn » → MV. Une simple description (« Un colporteur »,
  // « Le garde ») n'a qu'une majuscule, celle de l'article : on prend alors
  // l'initiale du dernier mot.
  function initials(name: string): string {
    const words = name.split(/[\s-]+/).filter(Boolean);
    const caps = words.filter((w) => /^\p{Lu}/u.test(w));
    const pick = caps.length >= 2 || words.length === 1 ? caps.slice(0, 2) : [words.at(-1) ?? name];
    return pick.map((w) => w[0].toUpperCase()).join("") || "?";
  }

  // ── Action libre ──
  let draft = $state("");
  function submitDraft(e: SubmitEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !canAct) return;
    draft = "";
    void game.act(text);
  }

  // Raccourcis : 1-3 pour les options, Entrée sur le bouton de jet.
  function onkey(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const n = Number(e.key);
    if (canAct && n >= 1 && n <= options.length) {
      e.preventDefault();
      void game.act(options[n - 1]);
    }
  }

  // ── Défilement du récit ──
  let story: HTMLElement | undefined = $state();
  let pinned = true;
  function onscroll() {
    if (!story) return;
    pinned = story.scrollHeight - story.scrollTop - story.clientHeight < 80;
  }
  $effect(() => {
    void game.feed.length;
    void game.live;
    void scene;
    if (!pinned || !story) return;
    void tick().then(() => story?.scrollTo({ top: story.scrollHeight, behavior: "smooth" }));
  });

  let confirmFinish = $state(false);
</script>

<svelte:window onkeydown={onkey} />

<div class="stage">
  <section class="scenery" class:has-image={backdrop}>
    {#key backdrop}
      <div class="backdrop" style={backdrop ? `background-image: url("${backdrop}")` : ""} in:fade={{ duration: 700 }}></div>
    {/key}
    <div class="veil"></div>

    <header class="top">
      <a class="quit" href="#/" aria-label="Quitter la partie (elle reste sauvegardée)">
        <Icon name="arrow" size={18} />
      </a>
      <div class="where">
        <p class="universe">{title} · Acte {(game.state?.act_index ?? 0) + 1}</p>
        {#key scene?.location}
          <h1 in:fly={{ y: 10, duration: 400 }}>{scene?.location ?? "—"}</h1>
        {/key}
        {#if locationEntry?.summary}<p class="place-note">{locationEntry.summary}</p>{/if}
      </div>
      <div class="souffle" aria-label="Souffle : {game.souffle} sur {game.souffleMax}">
        {#each Array(game.souffleMax) as _, i (i)}
          <span class="orb" class:full={i < game.souffle}></span>
        {/each}
        <span class="souffle-label">Souffle</span>
      </div>
    </header>

    {#if cast.length}
      <ul class="cast" aria-label="Présents">
        {#each cast as person (person.name)}
          <li class="person" in:fly={{ y: 16, duration: 360 }}>
            <button
              type="button"
              class="portrait"
              class:known={person.entry}
              class:talk={person.talk && canAct}
              disabled={!person.talk || !canAct}
              aria-label={person.talk ? person.talk.label : person.name}
              onclick={() => person.talk && game.act(person.talk.label)}
            >
              {#if person.entry?.image_url}
                <img src={person.entry.image_url} alt="" />
              {:else}
                <span class="monogram">{initials(person.name)}</span>
              {/if}
              {#if person.talk && canAct}<span class="speak"><Icon name="user" size={13} /></span>{/if}
            </button>
            <span class="name">{person.name}</span>
            {#if person.entry?.summary}
              <span class="card" role="tooltip">
              {person.entry.summary}
              {#if person.talk && canAct}<em>{person.talk.label}</em>{/if}
            </span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="panel">
    <div class="story" bind:this={story} {onscroll} aria-live="polite">
      {#each game.feed as item, i (i)}
        {#if item.kind === "gm"}
          <div class="gm" class:recent={i >= game.feed.length - 2}>{@html narrationHtml(item.text)}</div>
        {:else if item.kind === "player"}
          <p class="player">{item.text}</p>
        {:else}
          <div class="past-roll"><Dice roll={item.roll} compact /></div>
        {/if}
      {/each}
      {#if game.live}
        <div class="gm recent live">{@html narrationHtml(game.live)}<span class="caret"></span></div>
      {:else if game.busy && !game.rolling}
        <p class="thinking" in:fade>{game.closingAct ? "L'acte se referme…" : "Le narrateur prend la parole…"}</p>
      {/if}
    </div>

    <div class="actions">
      {#if game.error}
        <div class="error" in:fade>
          <p>{game.error}</p>
          {#if game.lastAction && !game.busy}
            <button type="button" onclick={() => game.act(game.lastAction!)}>Rejouer l'action</button>
          {/if}
        </div>
      {/if}

      {#if game.rolling}
        <div class="roll-card rolling" in:fade><Dice roll={game.rolling} animate /></div>
      {:else if roll}
        <div class="roll-card" in:fly={{ y: 12, duration: 300 }}>
          <p class="roll-eyebrow"><Icon name="dice" size={16} /> Jet requis</p>
          <p class="roll-reason">{roll.reason}</p>
          <p class="roll-terms">
            Difficulté {DIFFICULTY_LABEL[roll.difficulty].toLowerCase()} (réussite à {THRESHOLD[roll.difficulty]}+)
            {#if STANCE_LABEL[roll.stance]}· {STANCE_LABEL[roll.stance]}{/if}
            {#each roll.bonuses as b (b.source + b.why)}
              · {b.source === "weakness" ? "−1" : "+1"} {BONUS_LABEL[b.source] ?? b.source}
            {/each}
          </p>
          <button class="roll-btn" type="button" disabled={game.busy} onclick={() => game.roll()}>
            Lancer {poolSize(roll)} dé{poolSize(roll) > 1 ? "s" : ""}
          </button>
        </div>
      {:else}
        {#if options.length && canAct}
          <ol class="choices">
            {#each options as option, i (option)}
              <li in:fly={{ y: 10, duration: 280, delay: i * 60 }}>
                <button type="button" onclick={() => game.act(option)}>
                  <span class="key">{i + 1}</span>
                  <span>{option}</span>
                </button>
              </li>
            {/each}
          </ol>
        {/if}
        <form class="free" onsubmit={submitDraft}>
          <input
            bind:value={draft}
            maxlength="4000"
            placeholder={options.length ? "Autre action…" : "Que faites-vous ?"}
            aria-label="Votre action"
            disabled={game.busy}
          />
          <button type="submit" disabled={!canAct || !draft.trim()} aria-label="Envoyer">
            <Icon name="arrow" size={18} />
          </button>
        </form>
      {/if}

      <div class="end-row">
        {#if confirmFinish}
          <span>Clore la partie et écrire son résumé ?</span>
          <button type="button" class="link" onclick={() => (confirmFinish = false)}>Non</button>
          <button type="button" class="link danger" disabled={game.busy} onclick={onfinish}>Oui, terminer</button>
        {:else}
          <button type="button" class="link" disabled={game.busy} onclick={() => (confirmFinish = true)}>
            Terminer la partie
          </button>
        {/if}
      </div>
    </div>
  </section>
</div>

<style>
  .stage {
    display: grid;
    grid-template-columns: minmax(0, 1fr) min(640px, 48vw);
    height: 100dvh;
    background: var(--lf-bg);
    color: var(--lf-text);
    overflow: hidden;
  }

  /* ── Décor ── */
  .scenery {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
    background:
      radial-gradient(120% 80% at 30% 20%, var(--lf-accent-soft), transparent 60%),
      radial-gradient(90% 70% at 80% 90%, var(--lf-live-soft), transparent 60%),
      var(--lf-bg-deep);
  }
  .backdrop {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center;
    transform: scale(1.04);
    animation: drift 40s ease-in-out infinite alternate;
  }
  @keyframes drift {
    to {
      transform: scale(1.1) translate(-1.5%, -1%);
    }
  }
  .veil {
    position: absolute;
    inset: 0;
    background: linear-gradient(to bottom, rgb(0 0 0 / 0.55), transparent 35%, transparent 55%, rgb(0 0 0 / 0.65));
  }
  .scenery:not(.has-image) .veil {
    background: none;
  }
  .has-image {
    color: #f5efe6;
  }

  .top {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: var(--lf-space-4);
    padding: var(--lf-space-6) var(--lf-space-8);
  }
  .quit {
    display: grid;
    place-items: center;
    flex: none;
    width: 2.25rem;
    height: 2.25rem;
    margin-top: 0.2rem;
    border-radius: 50%;
    border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
    color: inherit;
    transform: scaleX(-1);
    transition: background var(--lf-dur-fast) var(--lf-ease);
  }
  .quit:hover {
    background: color-mix(in srgb, currentColor 12%, transparent);
  }
  .where {
    flex: 1;
    min-width: 0;
  }
  .universe {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-sm);
    letter-spacing: 0.12em;
    text-transform: uppercase;
    opacity: 0.75;
  }
  h1 {
    font-family: var(--lf-font-display);
    font-size: clamp(2rem, 4.2vw, 3.6rem);
    font-weight: 400;
    line-height: 1.02;
    letter-spacing: 0.01em;
    text-transform: uppercase;
    text-wrap: balance;
  }
  .has-image h1 {
    text-shadow: 0 2px 24px rgb(0 0 0 / 0.5);
  }
  .place-note {
    max-width: 46ch;
    margin-top: var(--lf-space-2);
    font-family: var(--lf-font-story);
    font-style: italic;
    opacity: 0.8;
  }

  .souffle {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    margin-top: 0.4rem;
  }
  .orb {
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 50%;
    border: 1.5px solid var(--lf-danger);
    transition: background var(--lf-dur-slow) var(--lf-ease);
  }
  .orb.full {
    background: var(--lf-danger);
    box-shadow: 0 0 10px color-mix(in srgb, var(--lf-danger) 60%, transparent);
  }
  .souffle-label {
    margin-left: 4px;
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-xs);
    letter-spacing: 0.12em;
    text-transform: uppercase;
    opacity: 0.75;
  }

  .cast {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-5);
    padding: var(--lf-space-6) var(--lf-space-8) var(--lf-space-8);
    list-style: none;
  }
  .person {
    position: relative;
    display: grid;
    justify-items: center;
    gap: var(--lf-space-2);
    width: 6.5rem;
  }
  .portrait {
    position: relative;
    display: grid;
    place-items: center;
    padding: 0;
    color: inherit;
    font: inherit;
    cursor: default;
    width: 5.5rem;
    height: 5.5rem;
    overflow: hidden;
    border-radius: 50%;
    border: 2px solid color-mix(in srgb, currentColor 35%, transparent);
    background: var(--lf-surface-sunken);
    box-shadow: var(--lf-shadow);
  }
  .portrait.known {
    border-color: var(--lf-accent);
  }
  .portrait:disabled {
    opacity: 1;
  }
  .portrait.talk {
    cursor: pointer;
    transition:
      transform var(--lf-dur) var(--lf-ease),
      box-shadow var(--lf-dur) var(--lf-ease);
  }
  .portrait.talk:hover {
    transform: translateY(-3px);
    box-shadow: 0 0 0 3px var(--lf-accent-soft), var(--lf-shadow-lg);
  }
  .speak {
    position: absolute;
    right: 2px;
    bottom: 2px;
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 50%;
    background: var(--lf-accent);
    color: var(--lf-on-accent);
  }
  .card em {
    display: block;
    margin-top: var(--lf-space-2);
    color: var(--lf-accent);
    font-style: normal;
    font-weight: 600;
  }
  .portrait img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .monogram {
    font-family: var(--lf-font-display);
    font-size: 1.9rem;
    color: var(--lf-text-dim);
  }
  .name {
    font-family: var(--lf-font-label);
    font-weight: 600;
    font-size: var(--lf-text-md);
    letter-spacing: 0.03em;
    text-align: center;
    line-height: 1.1;
  }
  .has-image .name {
    text-shadow: 0 1px 8px rgb(0 0 0 / 0.7);
  }
  .card {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 50%;
    z-index: 2;
    width: 16rem;
    padding: var(--lf-space-3) var(--lf-space-4);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface-raised);
    color: var(--lf-text);
    font-size: var(--lf-text-sm);
    box-shadow: var(--lf-shadow-lg);
    opacity: 0;
    pointer-events: none;
    transform: translate(-50%, 6px);
    transition:
      opacity var(--lf-dur) var(--lf-ease),
      transform var(--lf-dur) var(--lf-ease);
  }
  .person:hover .card {
    opacity: 1;
    transform: translate(-50%, 0);
  }

  /* ── Panneau de lecture ── */
  .panel {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 1px solid var(--lf-border);
    background: var(--lf-surface);
  }
  .story {
    flex: 1;
    overflow-y: auto;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-6);
    font-family: var(--lf-font-story);
    font-size: 1.14rem;
    line-height: 1.65;
    scrollbar-width: thin;
  }
  .gm {
    color: var(--lf-text-dim);
    transition: color var(--lf-dur-slow) var(--lf-ease);
  }
  .gm.recent {
    color: var(--lf-text);
  }
  .gm :global(p + p) {
    margin-top: 0.85em;
  }
  .gm + .gm,
  .player + .gm,
  .past-roll + .gm {
    margin-top: 1.2em;
  }
  .player {
    margin: 1.4em 0 1.2em auto;
    max-width: 85%;
    padding: var(--lf-space-2) var(--lf-space-4);
    border-left: 2px solid var(--lf-accent);
    font-family: var(--lf-font-ui);
    font-size: var(--lf-text-md);
    color: var(--lf-text-dim);
    font-style: italic;
  }
  .past-roll {
    margin: 1em 0;
  }
  .caret {
    display: inline-block;
    width: 0.5em;
    height: 1em;
    margin-left: 2px;
    vertical-align: -0.12em;
    background: var(--lf-live);
    animation: blink 1s steps(1) infinite;
  }
  @keyframes blink {
    50% {
      opacity: 0;
    }
  }
  .live :global(p:last-of-type) {
    display: inline;
  }
  .thinking {
    margin-top: 1.2em;
    font-family: var(--lf-font-ui);
    font-size: var(--lf-text-sm);
    color: var(--lf-live);
    animation: breathe 1.6s var(--lf-ease) infinite alternate;
  }
  @keyframes breathe {
    from {
      opacity: 0.45;
    }
  }

  /* ── Actions ── */
  .actions {
    display: grid;
    gap: var(--lf-space-3);
    padding: var(--lf-space-4) var(--lf-space-8) var(--lf-space-5);
    border-top: 1px solid var(--lf-border);
    background: var(--lf-surface-raised);
  }
  .choices {
    display: grid;
    gap: var(--lf-space-2);
    list-style: none;
    padding: 0;
  }
  .choices button {
    display: flex;
    align-items: baseline;
    gap: var(--lf-space-3);
    width: 100%;
    padding: var(--lf-space-3) var(--lf-space-4);
    border: 1px solid var(--lf-border-strong);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: var(--lf-text);
    font: inherit;
    font-family: var(--lf-font-story);
    font-size: 1.02rem;
    line-height: 1.4;
    text-align: left;
    cursor: pointer;
    transition:
      border-color var(--lf-dur-fast) var(--lf-ease),
      background var(--lf-dur-fast) var(--lf-ease),
      transform var(--lf-dur-fast) var(--lf-ease);
  }
  .choices button:hover {
    border-color: var(--lf-accent);
    background: var(--lf-accent-soft);
    transform: translateX(3px);
  }
  .key {
    flex: none;
    font-family: var(--lf-font-label);
    font-weight: 700;
    color: var(--lf-accent);
  }
  .free {
    display: flex;
    gap: var(--lf-space-2);
  }
  .free input {
    flex: 1;
    min-width: 0;
    padding: 0.65rem 0.9rem;
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: var(--lf-text);
    font: inherit;
  }
  .free input:focus {
    outline: none;
    border-color: var(--lf-accent);
  }
  .free button {
    display: grid;
    place-items: center;
    width: 2.75rem;
    border: none;
    border-radius: var(--lf-radius-md);
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    cursor: pointer;
  }
  .free button:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .roll-card {
    display: grid;
    gap: var(--lf-space-2);
    padding: var(--lf-space-4) var(--lf-space-5);
    border: 1px solid var(--lf-live);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-live-soft);
  }
  .roll-card.rolling {
    justify-items: start;
  }
  .roll-eyebrow {
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-sm);
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--lf-live);
  }
  .roll-reason {
    font-family: var(--lf-font-story);
    font-size: 1.08rem;
  }
  .roll-terms {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .roll-btn {
    justify-self: start;
    margin-top: var(--lf-space-2);
    padding: 0.7rem 1.4rem;
    border: none;
    border-radius: var(--lf-radius-md);
    background: var(--lf-live);
    color: #fff;
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-lg);
    font-weight: 700;
    letter-spacing: 0.04em;
    cursor: pointer;
  }
  .roll-btn:disabled {
    opacity: 0.5;
  }

  .error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-3);
    padding: var(--lf-space-3) var(--lf-space-4);
    border-radius: var(--lf-radius-md);
    background: color-mix(in srgb, var(--lf-danger) 12%, transparent);
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  .error button {
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 700;
    text-decoration: underline;
    cursor: pointer;
  }
  .end-row {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: var(--lf-space-3);
    font-size: var(--lf-text-xs);
    color: var(--lf-text-faint);
  }
  .link {
    border: none;
    background: none;
    color: var(--lf-text-faint);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .link:hover {
    color: var(--lf-text);
  }
  .link.danger {
    color: var(--lf-danger);
    font-weight: 600;
  }

  @media (max-width: 900px) {
    .stage {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
    }
    .scenery {
      min-height: 32dvh;
    }
    .top {
      padding: var(--lf-space-4) var(--lf-space-5);
    }
    .place-note {
      display: none;
    }
    .cast {
      gap: var(--lf-space-3);
      padding: var(--lf-space-3) var(--lf-space-5) var(--lf-space-4);
    }
    .person {
      width: 4.25rem;
    }
    .portrait {
      width: 3.5rem;
      height: 3.5rem;
    }
    .monogram {
      font-size: 1.3rem;
    }
    .name {
      font-size: var(--lf-text-xs);
    }
    .card {
      display: none;
    }
    .panel {
      border-left: none;
      border-top: 1px solid var(--lf-border);
    }
    .story {
      padding: var(--lf-space-5) var(--lf-space-5) var(--lf-space-4);
      font-size: 1.05rem;
    }
    .actions {
      padding: var(--lf-space-3) var(--lf-space-5) var(--lf-space-4);
    }
  }
</style>
