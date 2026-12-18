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
export const MAX_PREVIOUSLY_CHARS = 8000;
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
  if (prev.summaryMd?.trim()) parts.push(`### Résumé\n${prev.summaryMd.trim()}`);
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
