// Continuité d'une partie : ce qu'une SUITE hérite de la partie précédente,
// et ce que l'auteur ajoute EN COURS de partie (événements, fil rouge revu).
//
// Logique pure, testable. Deux contraintes de cache la façonnent :
// - « La partie précédente » est figée à l'init de la suite : elle va donc au
//   prompt système, préfixe mis en cache, sans jamais le faire varier.
// - Les ajouts en cours de partie, eux, arrivent n'importe quand : ils voyagent
//   dans le [CONTEXTE DU TOUR], jamais dans le prompt système (le réécrire
//   ferait repasser toute la partie plein tarif).

import type { Journal } from "./journal";

/** Plafond du récapitulatif hérité : il s'ajoute au prompt de chaque tour. */
export const MAX_PREVIOUSLY_CHARS = 14000;
/** Le récit tiré du livre : la part du lion du récapitulatif. */
export const MAX_BOOK_RECAP_CHARS = 9000;
/** Ce que le rédacteur du récapitulatif lit du livre, au plus. */
const MAX_BOOK_SOURCE_CHARS = 600_000;
const MAX_LOOSE_TURNS_CHARS = 80_000;
export const MAX_EVENT_CHARS = 500;
/** Événements en attente à la fois : au-delà, l'auteur écrit un scénario. */
export const MAX_PENDING_EVENTS = 3;
/** Un événement introduit reste rappelé quelques tours, puis s'efface. */
export const EVENT_ECHO_TURNS = 3;
/** Tours minimum entre deux choix décisifs (garde-fou serveur). */
export const PIVOT_COOLDOWN_TURNS = 8;
/** Le MJ est prévenu d'un choix décisif récent pendant ce nombre de tours. */
export const PIVOT_NOTICE_TURNS = 15;

export interface PreviousSession {
  bibleTitle: string;
  characterName: string | null;
  trame: string | null;
  /** Résumé de fin de partie (/finish), s'il existe. */
  summaryMd: string | null;
  /** « Précédemment », rédigé d'après le livre : remplace résumé et actes. */
  bookRecap?: string | null;
  acts: Array<{ act_index: number; title: string | null; context_summary_md: string }>;
  facts: string[];
  journal: Journal | null;
  /** Dernière narration du MJ, là où la partie s'est arrêtée. */
  lastNarration: string | null;
}

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max).trimEnd() + " […]" : s);

/**
 * Récapitulatif hérité par une suite, en Markdown. Le plus précieux d'abord
 * (résumé, puis actes, faits, quêtes et objets) : si le plafond coupe, c'est
 * la dernière scène qui saute, pas l'histoire.
 */
export function buildPreviously(prev: PreviousSession): string {
  const parts: string[] = [];
  if (prev.bookRecap?.trim()) parts.push(clip(prev.bookRecap.trim(), MAX_BOOK_RECAP_CHARS));
  else if (prev.summaryMd?.trim()) parts.push(`### Résumé\n${prev.summaryMd.trim()}`);
  else if (prev.acts.length) {
    parts.push(
      prev.acts
        .map((a) => `### Acte ${a.act_index + 1}${a.title ? ` — ${a.title}` : ""}\n${a.context_summary_md.trim()}`)
        .join("\n\n"),
    );
  }
  if (prev.facts.length) {
    parts.push(`### Faits établis\n${prev.facts.slice(-30).map((f) => `- ${f}`).join("\n")}`);
  }
  const quests = (prev.journal?.quests ?? []).filter((q) => q.status === "active");
  if (quests.length) {
    parts.push(
      `### Quêtes restées ouvertes\n${quests
        .map((q) => `- ${q.name}${q.objective ? ` : ${q.objective}` : ""}`)
        .join("\n")}`,
    );
  }
  const done = (prev.journal?.quests ?? []).filter((q) => q.status !== "active");
  if (done.length) {
    parts.push(
      `### Quêtes closes\n${done
        .slice(-10)
        .map((q) => `- ${q.name} (${q.status === "done" ? "réussie" : "échouée"})`)
        .join("\n")}`,
    );
  }
  const items = prev.journal?.items ?? [];
  if (items.length) {
    parts.push(`### Ce que le personnage possède\n${items.map((i) => `- ${i.name}${i.note ? ` — ${i.note}` : ""}`).join("\n")}`);
  }
  let body = parts.join("\n\n");
  if (prev.lastNarration?.trim()) {
    const room = MAX_PREVIOUSLY_CHARS - body.length - 40;
    if (room > 400) {
      body += `${body ? "\n\n" : ""}### Dernière scène jouée\n${clip(prev.lastNarration.trim(), Math.min(room, 2500))}`;
    }
  }
  return clip(body || "(La partie précédente n'a laissé aucune trace écrite.)", MAX_PREVIOUSLY_CHARS);
}

/**
 * Bloc du prompt système d'une suite. Figé à l'init : stable pour le cache.
 * `episode` : le rang de CETTE partie dans la saga (2 pour une première suite).
 */
export function previouslyBlock(previously: string | null | undefined, episode = 2): string {
  if (!previously) return "";
  return `

== LA PARTIE PRÉCÉDENTE ==
Cette session est la SUITE d'une partie déjà jouée dans cet univers (épisode
${episode} de la saga). Voici ce qui s'y est passé. C'est désormais de
l'histoire établie, au même titre que le canon pour cette partie : le
personnage s'en souvient, les PNJ aussi, et rien ne la contredit. Les quêtes
restées ouvertes sont autant de fils à reprendre — sans obligation de les
reprendre tous dès la première scène.
La scène 1 ouvre un nouvel épisode : un peu de temps a pu passer, mais le
monde et les conséquences sont ceux que la partie précédente a laissés.
Entre deux épisodes, l'auteur a pu retravailler le canon et les fiches : ce
récapitulatif dit ce qui s'est PASSÉ, pas ce que sont les pouvoirs ou les
personnages aujourd'hui. Là où il diverge du canon ou des fiches du codex
fournies à chaque tour, ce sont eux qui font foi.

${previously}`;
}

/** Ouverture de la scène 1 d'une suite : à ajouter au message de mise en place. */
export const SEQUEL_OPENING = `

C'est une SUITE : ouvre la scène 1 en faisant sentir ce qui a changé depuis
la partie précédente (le temps passé, les conséquences), puis lance l'épisode.`;

// ── Ajouts de l'auteur en cours de partie ───────────────────────────────

export interface DirectionEvent {
  id: string;
  text: string;
  created_at: number;
  /** Tour (turn_count) où le MJ l'a reçu ; null tant qu'il attend. */
  delivered_turn: number | null;
}

export interface Direction {
  /**
   * Fil rouge revu en cours de partie. `undefined` : celui de l'init vaut
   * toujours (il est au prompt système) ; null : l'auteur l'a retiré.
   */
  trame?: string | null;
  events: DirectionEvent[];
}

export function readDirection(raw: unknown): Direction {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<Direction>;
  return {
    ...(o.trame !== undefined ? { trame: o.trame } : {}),
    events: Array.isArray(o.events) ? o.events : [],
  };
}

export function normalizeEvent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t ? t.slice(0, MAX_EVENT_CHARS) : null;
}

/**
 * Consigne du tour pour le MJ : le fil rouge s'il a changé depuis l'init,
 * les événements qui attendent, ceux tout juste introduits, et un choix
 * décisif récent. Vide quand il n'y a rien à dire — le contexte du tour reste
 * alors identique à ce qu'il était avant cette fonctionnalité.
 */
export function buildDirectionContext(input: {
  direction: Direction;
  initialTrame: string | null;
  turn: number;
  lastPivotTurn: number | null;
}): string {
  const lines: string[] = [];
  const { direction, initialTrame, turn } = input;
  if (direction.trame !== undefined && direction.trame !== initialTrame) {
    lines.push(
      direction.trame
        ? `Fil rouge REVU par l'auteur en cours de partie — il remplace celui donné au début : ${direction.trame}
Oriente désormais les scènes vers lui, progressivement et sans rupture : rien
de ce qui a été joué n'est effacé.`
        : `L'auteur a retiré le fil rouge : laisse désormais la partie suivre le joueur.`,
    );
  }
  const pending = direction.events.filter((e) => e.delivered_turn === null);
  if (pending.length) {
    lines.push(
      `Événement${pending.length > 1 ? "s" : ""} voulu${pending.length > 1 ? "s" : ""} par l'auteur, à faire advenir DÈS CE TOUR :
${pending.map((e) => `- ${e.text}`).join("\n")}
Amène-le dans la fiction de façon naturelle et cohérente avec la scène et le
canon (une irruption, une nouvelle, un signe, une conséquence). Il s'impose au
monde, pas au personnage : le joueur reste libre d'y réagir comme il veut.`,
    );
  }
  const echo = direction.events.filter(
    (e) => e.delivered_turn !== null && turn - e.delivered_turn < EVENT_ECHO_TURNS,
  );
  if (echo.length) {
    lines.push(
      `Événement${echo.length > 1 ? "s" : ""} introduit${echo.length > 1 ? "s" : ""} il y a peu, à continuer de faire vivre :
${echo.map((e) => `- ${e.text}`).join("\n")}`,
    );
  }
  if (input.lastPivotTurn !== null && turn - input.lastPivotTurn < PIVOT_NOTICE_TURNS) {
    const ago = Math.max(1, turn - input.lastPivotTurn);
    lines.push(`Un choix décisif a été proposé il y a ${ago} tour${ago > 1 ? "s" : ""} : pivot reste vide.`);
  }
  return lines.length ? `Consignes de l'auteur pour ce tour :\n${lines.join("\n\n")}` : "";
}

/** Marque reçus les événements en attente envoyés au MJ avant `sentAt`. */
export function markDelivered(direction: Direction, sentAt: number, turn: number): Direction {
  return {
    ...direction,
    events: direction.events.map((e) =>
      e.delivered_turn === null && e.created_at <= sentAt ? { ...e, delivered_turn: turn } : e,
    ),
  };
}

// ── Le livre comme source du récapitulatif ──────────────────────────────

export interface RecapChapter {
  number: number;
  title: string;
  text: string;
}

/**
 * Commande du « Précédemment » d'une suite, rédigé d'après le livre de
 * l'épisode : la version la plus riche de ce qui s'est passé (dialogues,
 * relations, noms). Appelé UNE fois, à la création de la suite ; le résultat
 * est figé dans son prompt système, jamais le livre entier.
 */
export function buildBookRecapMessage(input: {
  bibleTitle: string;
  characterName: string | null;
  chapters: RecapChapter[];
  /** Ce qui a été joué après le dernier chapitre écrit, en transcription. */
  looseTurns: string | null;
}): string {
  // Trop long : les DERNIERS chapitres comptent le plus pour la suite.
  let chapters = input.chapters;
  let dropped = 0;
  while (chapters.length > 1 && chapters.reduce((n, c) => n + c.text.length, 0) > MAX_BOOK_SOURCE_CHARS) {
    chapters = chapters.slice(1);
    dropped++;
  }
  const book = chapters
    .map((c) => `## Chapitre ${c.number} — ${c.title}\n\n${c.text.trim()}`)
    .join("\n\n");
  const loose = input.looseTurns?.trim()
    ? `

Après le dernier chapitre, la partie a continué ; voici la transcription de
ce qui n'a pas encore été mis en roman (JOUEUR / MJ) :
<<<TRANSCRIPTION
${input.looseTurns.trim().slice(-MAX_LOOSE_TURNS_CHARS)}
TRANSCRIPTION>>>`
    : "";
  const hero = input.characterName ? `Le héros s'appelle ${input.characterName}. ` : "";
  return `Voici le livre d'une partie de jeu de rôle jouée dans l'univers « ${input.bibleTitle} ». ${hero}Une SUITE va être jouée, avec le même personnage.
${dropped ? `(Les ${dropped} premiers chapitres ont été omis faute de place.)\n` : ""}
<<<LIVRE
${book}
LIVRE>>>${loose}

Rédige le « Précédemment » que le meneur de jeu de la suite gardera sous les
yeux pendant toute la partie. Il n'a lu ni le livre ni la partie : tout ce
qu'il saura vient de toi. En Markdown, ces sections exactement :

### L'histoire jusqu'ici
Le récit condensé, dans l'ordre, au passé : les événements qui comptent,
les choix du héros et leurs conséquences. Pas de style, de la clarté.
### Personnages
Chaque personnage qui compte (compagnons, alliés, rivaux, ennemis) : qui il
est, ce qui le lie au héros, où il en est à la fin. Noms exacts.
### Ce que le héros a et sait
Compagnons, objets, pouvoirs, secrets appris, réputation.
### Fils ouverts
Promesses, menaces, mystères et quêtes en suspens, du plus brûlant au plus
lointain.
### Ton et motifs
Deux ou trois phrases : le registre de la partie, ses images et ses
répliques qui reviennent, ce que la suite doit garder.

Au plus 1 500 mots en tout. N'invente rien qui ne soit dans le livre ou la
transcription. Réponds par le Markdown seul.`;
}
