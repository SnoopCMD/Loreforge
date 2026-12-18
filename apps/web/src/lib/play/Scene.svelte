<script lang="ts">
  import Thinking from "../ui/Thinking.svelte";
  import { tick } from "svelte";
  import { fade, fly } from "svelte/transition";
  import Icon from "../ui/Icon.svelte";
  import Dice from "./Dice.svelte";
  import GameMenu, { type MenuTab } from "./GameMenu.svelte";
  import type { FeedItem, Game } from "./game.svelte";
  import { BONUS_LABEL, DIFFICULTY_LABEL, poolSize, STANCE_LABEL, THRESHOLD } from "./rules";
  import { narrationHtml } from "./text";

  // Écran de scène (R3) : le décor du lieu courant, les PNJ présents, le récit
  // en panneau de lecture, et ce que le joueur peut faire — options, éléments
  // cliquables, action libre, jet de dés.
  let { game, title, onfinish }: { game: Game; title: string; onfinish: () => void } = $props();

  const scene = $derived(game.scene);
  const locationEntry = $derived(game.entry(scene?.refs?.location?.id));
  const backdrop = $derived(locationEntry?.image_url ?? null);
  // On parle à un présent en touchant son portrait : la conversation s'ouvre
  // dans le panneau. En conversation, toucher un autre présent l'y fait entrer.
  const cast = $derived(
    (scene?.refs?.present ?? scene?.present.map((name) => ({ name, id: null, kind: null })) ?? []).map((ref) => ({
      ...ref,
      entry: game.entry(ref.id),
      speaking: game.talk?.includes(ref.name) ?? false,
    })),
  );
  const talkWith = $derived(game.talk ? listNames(game.talk) : "");

  function listNames(names: string[]): string {
    return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} et ${names.at(-1)}`;
  }

  function touch(name: string) {
    if (!canAct) return;
    if (!game.talk) void game.openTalk([name]);
    else game.joinTalk(name);
  }

  // Le récit, découpé : les tours d'une conversation forment un bloc. Les
  // conversations passées se replient ; celle en cours occupe le panneau.
  type Block =
    | { kind: "item"; item: FeedItem; index: number }
    | { kind: "talk"; with: string[]; items: Array<{ item: FeedItem; index: number }> };
  const blocks = $derived.by(() => {
    const out: Block[] = [];
    game.feed.forEach((item, index) => {
      const last = out.at(-1);
      if (!item.talk?.length) out.push({ kind: "item", item, index });
      else if (last?.kind === "talk") {
        for (const n of item.talk) if (!last.with.includes(n)) last.with.push(n);
        last.items.push({ item, index });
      } else out.push({ kind: "talk", with: [...item.talk], items: [{ item, index }] });
    });
    return out;
  });
  // En conversation : seul l'échange en cours s'affiche (il peut être encore
  // vide, le temps que le MJ joue l'approche).
  const current = $derived.by(() => {
    if (!game.talk) return null;
    const last = blocks.at(-1);
    return last?.kind === "talk" ? last.items : [];
  });
  const visible = $derived(game.talk ? [] : blocks);
  const options = $derived(scene?.choices.flatMap((g) => g.options) ?? []);
  /** Choix décisif : rare, il se joue en cartes, à l'écran (jamais caché au tiroir). */
  const pivot = $derived(scene?.pivot?.options.length ? scene.pivot : null);
  let picked = $state<number | null>(null);
  $effect(() => {
    // Nouveau choix (ou plus de choix) : rien n'est présélectionné.
    void pivot;
    picked = null;
  });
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

  // ── Menu de jeu (R4) ──
  let menuOpen = $state(false);
  let menuTab = $state<MenuTab>("quests");
  function openMenu(tab?: MenuTab) {
    if (tab) menuTab = tab;
    menuOpen = true;
    toast = null;
  }

  // Une quête qui s'ouvre, avance ou se clôt, un objet gagné : un bandeau le
  // signale, et mène à l'onglet. Rien au chargement, seulement en cours de jeu.
  let toast = $state<{ text: string; tab: MenuTab } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let seen: Map<string, string> | null = null;
  $effect(() => {
    const j = game.journal;
    const now = new Map<string, string>([
      ...j.quests.map((q) => [`q:${q.name}`, `${q.status}|${q.objective}`] as [string, string]),
      ...j.items.map((i) => [`i:${i.name}`, ""] as [string, string]),
    ]);
    const before = seen;
    seen = now;
    if (!before) return;
    // Seulement ce qui compte : une quête qui s'ouvre ou se clôt. Un nouvel
    // objectif se lit dans le menu (point sur le bouton Quêtes).
    for (const q of j.quests) {
      const prev = before.get(`q:${q.name}`);
      const status = prev?.split("|")[0];
      if (prev && status === q.status) continue;
      const text = !prev
        ? `Nouvelle quête : ${q.name}`
        : q.status === "done"
          ? `Quête accomplie : ${q.name}`
          : q.status === "failed"
            ? `Quête échouée : ${q.name}`
            : `Quête reprise : ${q.name}`;
      return showToast(text, "quests");
    }
    const gained = j.items.find((i) => !before.has(`i:${i.name}`));
    if (gained) showToast(`Objet obtenu : ${gained.name}`, "inventory");
  });
  function showToast(text: string, tab: MenuTab) {
    toast = { text, tab };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 5000);
  }

  // Raccourcis : 1-3 pour les options, M pour le menu.
  function onkey(e: KeyboardEvent) {
    if (menuOpen) return;
    if (drawerOpen && e.key === "Escape") {
      drawerOpen = false;
      return;
    }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      openMenu();
      return;
    }
    const n = Number(e.key);
    if (canAct && n >= 1 && n <= options.length) {
      e.preventDefault();
      void game.act(options[n - 1]);
    }
  }

  // ── Défilement du récit ──
  // Pas de défilement automatique : le récit ne bouge que sous le doigt du
  // joueur. Le texte qui arrive sous le pli est signalé par « Suite », qui
  // mène au début du nouveau passage (puis avance d'un écran à la fois).
  let story: HTMLElement | undefined = $state();
  let atBottom = $state(true);
  let unseen = $state(false);
  /** Premier élément du récit arrivé hors de vue : là où « Suite » mène. */
  let jumpTo: number | null = null;
  let seenLength = 0;
  function onscroll() {
    if (!story) return;
    atBottom = story.scrollHeight - story.scrollTop - story.clientHeight < 40;
    if (atBottom) {
      unseen = false;
      jumpTo = null;
    }
  }
  $effect(() => {
    const length = game.feed.length;
    void game.live;
    void game.busy;
    void tick().then(() => {
      if (!story) return;
      if (length > seenLength && jumpTo === null && seenLength > 0) jumpTo = seenLength;
      seenLength = length;
      onscroll();
      if (!atBottom) unseen = true;
    });
  });
  function scrollToEl(el: Element, smooth: boolean) {
    if (!story) return;
    const top = story.scrollTop + el.getBoundingClientRect().top - story.getBoundingClientRect().top - 16;
    story.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
  }
  // À l'ouverture : on reprend au début du dernier passage du narrateur.
  let placed = false;
  $effect(() => {
    if (placed || !story || !game.feed.length) return;
    placed = true;
    void tick().then(() => {
      if (!story) return;
      const last = [...story.querySelectorAll(".gm[data-feed]")].at(-1);
      if (last) scrollToEl(last, false);
      else story.scrollTop = story.scrollHeight;
      seenLength = game.feed.length;
      onscroll();
      unseen = false;
    });
  });
  function readOn() {
    if (!story) return;
    const target =
      (jumpTo !== null ? story.querySelector(`[data-feed="${jumpTo}"]`) : null) ?? story.querySelector(".live");
    const viewTop = story.getBoundingClientRect().top;
    if (target && target.getBoundingClientRect().top > viewTop + 24) scrollToEl(target, true);
    else story.scrollBy({ top: story.clientHeight - 80, behavior: "smooth" });
    jumpTo = null;
  }

  // ── Suggestions de réponse ──
  // Téléphone et tablette : rangées dans un tiroir, pour laisser tout l'écran
  // à la lecture. Sur grand écran, elles restent sous le récit.
  const narrowQuery = matchMedia("(max-width: 900px)");
  let narrow = $state(narrowQuery.matches);
  $effect(() => {
    const on = () => (narrow = narrowQuery.matches);
    narrowQuery.addEventListener("change", on);
    return () => narrowQuery.removeEventListener("change", on);
  });
  let drawerOpen = $state(false);
  /** De nouvelles suggestions sont arrivées depuis la dernière ouverture. */
  let fresh = $state(false);
  let lastOptions = "";
  $effect(() => {
    const key = options.join("\n");
    if (key && key !== lastOptions) fresh = true;
    lastOptions = key;
    if (!options.length && !canAct) drawerOpen = false;
  });
  function openDrawer() {
    drawerOpen = true;
    fresh = false;
  }
  function choose(option: string) {
    drawerOpen = false;
    void game.act(option);
  }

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
      <!-- Téléphone : un seul bouton ouvre le menu (ses onglets font le reste). -->
      <button type="button" class="menu-one" aria-label="Menu de jeu" onclick={() => openMenu()}>
        <Icon name="more" size={20} />
        {#if game.journal.quests.some((q) => q.status === "active")}<span class="dot"></span>{/if}
      </button>
    </header>

    <nav class="menu-dock" aria-label="Menu de jeu">
      <button type="button" aria-label="Quêtes" title="Quêtes" onclick={() => openMenu("quests")}>
        <Icon name="quest" size={18} />
        {#if game.journal.quests.some((q) => q.status === "active")}<span class="dot"></span>{/if}
      </button>
      <button type="button" aria-label="Carte" title="Carte" onclick={() => openMenu("map")}><Icon name="map" size={18} /></button>
      <button type="button" aria-label="Inventaire" title="Inventaire" onclick={() => openMenu("inventory")}>
        <Icon name="gem" size={18} />
      </button>
      <button type="button" aria-label="Personnage" title="Personnage" onclick={() => openMenu("character")}>
        <Icon name="user" size={18} />
      </button>
      <button type="button" aria-label="Chroniques" title="Chroniques" onclick={() => openMenu("chronicles")}>
        <Icon name="feather" size={18} />
      </button>
    </nav>

    {#if toast}
      <button type="button" class="toast" in:fly={{ x: -20, duration: 300 }} out:fade onclick={() => openMenu(toast!.tab)}>
        <Icon name={toast.tab === "quests" ? "quest" : "gem"} size={16} />
        {toast.text}
      </button>
    {/if}

    {#if cast.length}
      <ul class="cast" aria-label="Présents">
        {#each cast as person (person.name)}
          <li class="person" in:fly={{ y: 16, duration: 360 }}>
            <button
              type="button"
              class="portrait"
              class:known={person.entry}
              class:speaking={person.speaking}
              class:talk={canAct && !person.speaking}
              disabled={!canAct || person.speaking}
              aria-label={person.speaking
                ? `En conversation avec ${person.name}`
                : game.talk
                  ? `Inviter ${person.name} dans la conversation`
                  : `Parler à ${person.name}`}
              onclick={() => touch(person.name)}
            >
              {#if person.entry?.image_url}
                <img src={person.entry.image_url} alt="" />
              {:else}
                <span class="monogram">{initials(person.name)}</span>
              {/if}
              {#if canAct && !person.speaking}
                <span class="speak"><Icon name={game.talk ? "plus" : "talk"} size={13} /></span>
              {/if}
            </button>
            <span class="name">{person.name}</span>
            {#if person.entry?.summary || (canAct && !person.speaking)}
              <span class="card" role="tooltip">
                {#if person.entry?.summary}<span class="summary">{person.entry.summary}</span>{/if}
                {#if canAct && !person.speaking}<em>{game.talk ? "L'inviter dans la conversation" : "Lui parler"}</em>{/if}
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="panel">
    {#if game.talk}
      <header class="talk-head" in:fly={{ y: -8, duration: 260 }}>
        <Icon name="talk" size={16} />
        <p>Conversation avec <strong>{talkWith}</strong></p>
        <button type="button" disabled={!canAct} onclick={() => game.closeTalk()}>Quitter la conversation</button>
      </header>
    {/if}
    <div class="story-wrap">
    <div class="story" class:dialogue={game.talk} bind:this={story} {onscroll} aria-live="polite">
      {#snippet feedItem(item: FeedItem, i: number)}
        {#if item.kind === "gm"}
          <div class="gm" data-feed={i} class:recent={i >= game.feed.length - 2}>{@html narrationHtml(item.text)}</div>
        {:else if item.kind === "player"}
          <p class="player" data-feed={i}>{item.text}</p>
        {:else}
          <div class="past-roll" data-feed={i}><Dice roll={item.roll} compact /></div>
        {/if}
      {/snippet}
      {#if current}
        {#each current as { item, index } (index)}{@render feedItem(item, index)}{/each}
      {/if}
      {#each visible as block, b (b)}
        {#if block.kind === "item"}
          {@render feedItem(block.item, block.index)}
        {:else}
          <details class="past-talk">
            <summary><Icon name="talk" size={14} /> Conversation avec {listNames(block.with)}</summary>
            {#each block.items as { item, index } (index)}{@render feedItem(item, index)}{/each}
          </details>
        {/if}
      {/each}
      {#if game.live}
        <div class="gm recent live">{@html narrationHtml(game.live)}<span class="caret"></span></div>
      {:else if game.busy && !game.rolling}
        <div class="thinking" in:fade><Thinking text={game.closingAct ? "L'acte se referme…" : "Le narrateur prend la parole…"} /></div>
      {/if}
    </div>
    {#if unseen}
      <button type="button" class="read-on" onclick={readOn} transition:fly={{ y: 10, duration: 200 }}>
        Suite <span aria-hidden="true">↓</span>
      </button>
    {/if}
    </div>

    <div class="actions">
      {#if game.sceneBreak && !game.busy}
        <div class="chapter-hint" in:fade>
          <span><Icon name="book" size={14} /> Fin de scène. Clore le chapitre du livre ici ?</span>
          <button type="button" class="link" onclick={() => game.closeChapter()}>Clore le chapitre</button>
          <button type="button" class="link" aria-label="Ignorer" onclick={() => (game.sceneBreak = false)}><Icon name="close" size={14} /></button>
        </div>
      {:else if game.chapterNote}
        <div class="chapter-hint" class:off={!game.chapterNote.ok} in:fade>
          <span><Icon name="book" size={14} /> {game.chapterNote.text}</span>
          {#if game.chapterNote.ok}<a class="link" href={`#/partie/${game.id}/livre`}>Lire le livre</a>{/if}
          <button type="button" class="link" aria-label="Fermer" onclick={() => (game.chapterNote = null)}><Icon name="close" size={14} /></button>
        </div>
      {/if}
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
        {#if pivot && canAct}
          <section class="pivot" aria-label={pivot.title} in:fly={{ y: 14, duration: 320 }}>
            <p class="pivot-eyebrow"><Icon name="sparkle" size={14} /> Choix décisif</p>
            <h2 class="pivot-title">{pivot.title}</h2>
            <ul class="pivot-cards">
              {#each pivot.options as option, i (option.name)}
                <li in:fly={{ y: 10, duration: 280, delay: i * 70 }}>
                  <button
                    type="button"
                    class="pivot-card"
                    class:picked={picked === i}
                    aria-pressed={picked === i}
                    onclick={() => (picked = picked === i ? null : i)}
                  >
                    <span class="pivot-name">{option.name}</span>
                    {#if option.pitch}<span class="pivot-pitch">{option.pitch}</span>{/if}
                  </button>
                </li>
              {/each}
            </ul>
            <div class="pivot-confirm">
              {#if picked !== null}
                <button type="button" class="pivot-go" onclick={() => game.act(pivot.options[picked!].action)}>
                  Choisir {pivot.options[picked].name}
                </button>
              {:else}
                <span class="pivot-hint">Ce choix comptera pour la suite. Touchez une carte, ou écrivez votre propre voie.</span>
              {/if}
            </div>
          </section>
        {/if}
        {#if options.length && canAct && !narrow}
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
          {#if narrow}
            <button
              type="button"
              class="ideas"
              class:fresh={fresh && options.length > 0 && canAct}
              aria-label={options.length && canAct ? `Suggestions de réponse (${options.length})` : "Suggestions et options"}
              aria-haspopup="dialog"
              aria-expanded={drawerOpen}
              onclick={openDrawer}
            >
              <Icon name="sparkle" size={18} />
              {#if options.length && canAct}<span class="count">{options.length}</span>{/if}
            </button>
          {/if}
          <input
            bind:value={draft}
            maxlength="4000"
            placeholder={game.talk
              ? `Que dites-vous à ${talkWith} ?`
              : options.length
                ? "Autre action…"
                : "Que faites-vous ?"}
            aria-label={game.talk ? "Votre réplique" : "Votre action"}
            disabled={game.busy}
          />
          <button type="submit" disabled={!canAct || !draft.trim()} aria-label="Envoyer">
            <Icon name="arrow" size={18} />
          </button>
        </form>
      {/if}

      {#if !narrow}
      <div class="end-row">
        {#if confirmFinish}
          <span>Clore la partie et écrire son résumé ?</span>
          <button type="button" class="link" onclick={() => (confirmFinish = false)}>Non</button>
          <button type="button" class="link danger" disabled={game.busy} onclick={onfinish}>Oui, terminer</button>
        {:else}
          <a class="link" href={`#/partie/${game.id}/livre`}>Le livre</a>
          <button type="button" class="link" disabled={game.busy} onclick={() => game.closeChapter()}>Clore le chapitre</button>
          <button type="button" class="link" disabled={game.busy} onclick={() => (confirmFinish = true)}>
            Terminer la partie
          </button>
        {/if}
      </div>
      {/if}
    </div>
  </section>
</div>

{#if narrow && drawerOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="drawer-veil" onclick={() => (drawerOpen = false)} transition:fade={{ duration: 160 }}></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-label="Suggestions de réponse" transition:fly={{ y: 60, duration: 260 }}>
    <button type="button" class="grab" aria-label="Fermer" onclick={() => (drawerOpen = false)}><span></span></button>
    <p class="drawer-title">Suggestions</p>
    {#if options.length && canAct}
      <ol class="choices">
        {#each options as option, i (option)}
          <li>
            <button type="button" onclick={() => choose(option)}>
              <span class="key">{i + 1}</span>
              <span>{option}</span>
            </button>
          </li>
        {/each}
      </ol>
    {:else}
      <p class="drawer-empty">
        {game.busy ? "Le narrateur parle encore…" : "Pas de suggestion pour ce moment : écrivez ce que vous faites."}
      </p>
    {/if}
    <div class="end-row">
      {#if confirmFinish}
        <span>Clore la partie et écrire son résumé ?</span>
        <button type="button" class="link" onclick={() => (confirmFinish = false)}>Non</button>
        <button type="button" class="link danger" disabled={game.busy} onclick={() => { drawerOpen = false; onfinish(); }}>Oui, terminer</button>
      {:else}
        <a class="link" href={`#/partie/${game.id}/livre`}>Le livre</a>
        <button type="button" class="link" disabled={game.busy} onclick={() => { drawerOpen = false; void game.closeChapter(); }}>Clore le chapitre</button>
        <button type="button" class="link" disabled={game.busy} onclick={() => (confirmFinish = true)}>Terminer la partie</button>
      {/if}
    </div>
  </div>
{/if}

{#if menuOpen}
  <GameMenu {game} bind:tab={menuTab} onclose={() => (menuOpen = false)} />
{/if}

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

  .menu-dock {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
    align-self: flex-end;
    margin: var(--lf-space-4) var(--lf-space-5) auto;
  }
  .menu-dock button {
    position: relative;
    display: grid;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    border: 1px solid var(--lf-border);
    border-radius: 50%;
    background: color-mix(in srgb, var(--lf-surface) 88%, transparent);
    backdrop-filter: blur(4px);
    color: var(--lf-text);
    box-shadow: var(--lf-shadow-sm);
    cursor: pointer;
    transition: transform var(--lf-dur) var(--lf-ease);
  }
  .menu-dock button:hover {
    transform: scale(1.08);
    border-color: var(--lf-accent);
  }
  .dot {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    background: var(--lf-accent);
  }
  .toast {
    position: absolute;
    z-index: 3;
    top: 42%;
    left: var(--lf-space-5);
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    max-width: calc(100% - 2 * var(--lf-space-5));
    padding: 0.65rem 1.1rem;
    border: 0;
    border-left: 3px solid var(--lf-accent);
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface-raised);
    color: var(--lf-text);
    box-shadow: var(--lf-shadow-lg);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .menu-one {
    display: none;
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
  .portrait.speaking {
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 4px var(--lf-accent-soft), 0 0 24px var(--lf-accent-soft);
  }
  .portrait.talk:hover {
    transform: translateY(-3px);
    box-shadow: 0 0 0 3px var(--lf-accent-soft), var(--lf-shadow-lg);
  }
  .talk-head {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    padding: var(--lf-space-3) var(--lf-space-5);
    border-bottom: 1px solid var(--lf-border);
    background: var(--lf-surface);
    color: var(--lf-accent);
  }
  .talk-head p {
    flex: 1;
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .talk-head strong {
    color: var(--lf-text);
  }
  .talk-head button {
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-pill, 999px);
    background: transparent;
    color: var(--lf-text);
    padding: 0.35rem 0.8rem;
    font: inherit;
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .talk-head button:hover:not(:disabled) {
    border-color: var(--lf-accent);
    color: var(--lf-accent);
  }
  .story.dialogue .player {
    align-self: flex-end;
    max-width: 80%;
    margin-left: auto;
    border: 0;
    border-radius: 14px 14px 4px 14px;
    background: var(--lf-accent-soft);
    padding: 0.55rem 0.9rem;
    font-style: normal;
  }
  .past-talk {
    margin: var(--lf-space-3) 0;
    border-left: 2px solid var(--lf-border);
    padding-left: var(--lf-space-3);
  }
  .past-talk summary {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
    cursor: pointer;
  }
  .past-talk[open] summary {
    margin-bottom: var(--lf-space-2);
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
  }
  .card .summary + em {
    margin-top: var(--lf-space-2);
  }
  .card em {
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
    left: 0;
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
    transform: translateY(6px);
    transition:
      opacity var(--lf-dur) var(--lf-ease),
      transform var(--lf-dur) var(--lf-ease);
  }
  .person:hover .card {
    opacity: 1;
    transform: none;
  }

  /* ── Panneau de lecture ── */
  .panel {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 1px solid var(--lf-border);
    background: var(--lf-surface);
  }
  .story-wrap {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .read-on {
    position: absolute;
    left: 50%;
    bottom: var(--lf-space-3);
    translate: -50% 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 40px;
    padding: 0 var(--lf-space-5);
    border: 0;
    border-radius: var(--lf-radius-pill);
    background: var(--lf-text);
    color: var(--lf-surface);
    font-family: var(--lf-font-label);
    font-size: 1rem;
    font-weight: 700;
    box-shadow: var(--lf-shadow);
    cursor: pointer;
  }
  .free .ideas {
    position: relative;
    display: inline-flex;
    width: auto;
    align-items: center;
    justify-content: center;
    gap: 4px;
    flex: none;
    min-width: 46px;
    padding: 0 10px;
    border: 1px solid var(--lf-border-strong);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: var(--lf-accent);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .free .ideas .count {
    font-family: var(--lf-font-label);
    font-weight: 700;
  }
  .free .ideas.fresh {
    border-color: var(--lf-accent);
    background: var(--lf-accent-soft);
    animation: ideas-pulse 1.4s var(--lf-ease) 2;
  }
  @keyframes ideas-pulse {
    50% {
      box-shadow: 0 0 0 5px var(--lf-accent-soft);
    }
  }
  .drawer-veil {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgb(0 0 0 / 0.35);
  }
  .drawer {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 41;
    display: grid;
    gap: var(--lf-space-3);
    max-height: 75dvh;
    overflow-y: auto;
    padding: 0 var(--lf-space-4) calc(var(--lf-space-4) + env(safe-area-inset-bottom));
    border-radius: var(--lf-radius-xl) var(--lf-radius-xl) 0 0;
    background: var(--lf-surface-raised);
    color: var(--lf-text);
    box-shadow: var(--lf-shadow-lg);
  }
  .grab {
    justify-self: center;
    display: grid;
    place-items: center;
    width: 80px;
    height: 28px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .grab span {
    width: 40px;
    height: 4px;
    border-radius: 2px;
    background: var(--lf-border-strong);
  }
  .drawer-title {
    font-family: var(--lf-font-label);
    font-size: var(--lf-text-sm);
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--lf-text-dim);
  }
  .drawer .choices button {
    min-height: 52px;
    align-items: center;
    padding: var(--lf-space-3) var(--lf-space-4);
    line-height: 1.35;
    -webkit-tap-highlight-color: transparent;
  }
  .drawer .choices button:hover {
    transform: none;
  }
  .drawer-empty {
    color: var(--lf-text-dim);
    font-family: var(--lf-font-story);
    font-style: italic;
  }
  .drawer .end-row {
    justify-content: center;
    padding-top: var(--lf-space-2);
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

  /* ── Choix décisif ── */
  .pivot {
    display: grid;
    gap: var(--lf-space-2);
  }
  .pivot-eyebrow {
    display: inline-flex;
    align-items: center;
    gap: var(--lf-space-1);
    margin: 0;
    font-family: var(--lf-font-label);
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--lf-accent);
  }
  .pivot-title {
    margin: 0;
    font-family: var(--lf-font-story);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .pivot-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: var(--lf-space-2);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .pivot-cards li {
    display: flex;
  }
  .pivot-card {
    display: grid;
    align-content: start;
    gap: var(--lf-space-1);
    width: 100%;
    padding: var(--lf-space-3) var(--lf-space-4);
    border: 1px solid var(--lf-border-strong);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface);
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition:
      border-color var(--lf-dur-fast) var(--lf-ease),
      background var(--lf-dur-fast) var(--lf-ease),
      transform var(--lf-dur-fast) var(--lf-ease);
  }
  .pivot-card:hover {
    border-color: var(--lf-accent);
    transform: translateY(-2px);
  }
  .pivot-card.picked {
    border-color: var(--lf-accent);
    background: var(--lf-accent-soft);
    box-shadow: 0 0 0 1px var(--lf-accent);
  }
  .pivot-name {
    font-family: var(--lf-font-story);
    font-size: 1.08rem;
    font-weight: 700;
  }
  .pivot-pitch {
    font-size: 0.9rem;
    line-height: 1.4;
    color: var(--lf-text-muted);
  }
  .pivot-confirm {
    display: flex;
    align-items: center;
    min-height: 2.4rem;
  }
  .pivot-hint {
    font-size: 0.85rem;
    color: var(--lf-text-muted);
  }
  .pivot-go {
    padding: var(--lf-space-2) var(--lf-space-5);
    border: 0;
    border-radius: var(--lf-radius-md);
    background: var(--lf-accent);
    color: var(--lf-on-accent);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  @media (max-width: 600px) {
    /* Les cartes défilent de côté : le récit garde l'écran. */
    .pivot-cards {
      display: flex;
      overflow-x: auto;
      scroll-snap-type: x mandatory;
      padding: 3px 1px var(--lf-space-1);
    }
    .pivot-cards li {
      flex: 0 0 72%;
      scroll-snap-align: start;
    }
    .pivot-title {
      font-size: 1.1rem;
    }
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
  .chapter-hint {
    display: flex;
    align-items: center;
    gap: var(--lf-space-3);
    flex-wrap: wrap;
    margin-bottom: var(--lf-space-2);
    padding: var(--lf-space-2) var(--lf-space-3);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .chapter-hint span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
  }
  .chapter-hint .link,
  .chapter-hint a.link {
    color: var(--lf-accent);
    text-decoration: none;
  }
  a.link {
    text-decoration: none;
  }
  .chapter-hint.off .link {
    color: var(--lf-text-faint);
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
    .menu-dock {
      position: absolute;
      right: var(--lf-space-4);
      bottom: var(--lf-space-4);
      flex-direction: row;
      margin: 0;
    }
    .menu-dock button {
      width: 2.3rem;
      height: 2.3rem;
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
  /* ── Téléphone : le récit d'abord. En-tête compact, un seul bouton de
     menu, présents en bande qui défile, options resserrées. Les options
     s'effacent quand on écrit sa propre action (clavier ouvert). ── */
  @media (max-width: 600px) {
    .scenery {
      min-height: 0;
    }
    .top {
      align-items: center;
      gap: var(--lf-space-3);
      padding: calc(var(--lf-space-3) + env(safe-area-inset-top)) var(--lf-space-4) var(--lf-space-2);
    }
    .quit {
      margin-top: 0;
    }
    .universe {
      overflow: hidden;
      font-size: 0.7rem;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    h1 {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      overflow: hidden;
      font-size: clamp(1.5rem, 7vw, 1.9rem);
    }
    .souffle {
      gap: 4px;
      margin-top: 0;
    }
    .orb {
      width: 0.7rem;
      height: 0.7rem;
    }
    .souffle-label,
    .menu-dock {
      display: none;
    }
    .menu-one {
      position: relative;
      display: grid;
      place-items: center;
      flex: none;
      width: 2.5rem;
      height: 2.5rem;
      border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
      border-radius: 50%;
      background: color-mix(in srgb, var(--lf-surface) 70%, transparent);
      color: inherit;
      -webkit-tap-highlight-color: transparent;
    }
    .cast {
      flex-wrap: nowrap;
      gap: var(--lf-space-2);
      overflow-x: auto;
      scrollbar-width: none;
      padding: var(--lf-space-1) var(--lf-space-4) var(--lf-space-3);
    }
    .person {
      flex: none;
      width: 3.75rem;
      gap: 2px;
    }
    .portrait {
      width: 2.75rem;
      height: 2.75rem;
    }
    .monogram {
      font-size: 1rem;
    }
    .speak {
      right: -2px;
      bottom: -2px;
      width: 1.1rem;
      height: 1.1rem;
    }
    .speak :global(svg) {
      width: 10px;
      height: 10px;
    }
    .portrait.talk {
      overflow: visible;
    }
    .name {
      max-width: 100%;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .toast {
      top: auto;
      bottom: var(--lf-space-2);
      left: var(--lf-space-4);
      max-width: calc(100% - 2 * var(--lf-space-4));
    }
    .story {
      padding: var(--lf-space-4) var(--lf-space-4) var(--lf-space-3);
      font-size: 1.04rem;
      line-height: 1.6;
    }
    .actions {
      gap: var(--lf-space-2);
      padding: var(--lf-space-3) var(--lf-space-3) calc(var(--lf-space-2) + env(safe-area-inset-bottom));
    }
    .free input {
      min-height: 46px;
      font-size: 16px; /* sous 16 px, Safari iOS zoome sur le champ */
    }
    .free button {
      width: 46px;
    }
    .roll-btn {
      width: 100%;
      min-height: 48px;
    }
  }
</style>
