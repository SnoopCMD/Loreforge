// Sièges d'une table (multi M1) : chaque personnage assis reçoit une clé
// courte et stable, J1…J8. Le MJ désigne les personnages par cette clé dans
// scene_update (énumération fixe du schéma, donc compatible avec le cache de
// prompt), et le serveur la traduit en character_id. Le rattachement par nom
// (« Yuna » pour « Yuna Thao », prénoms en double, surnoms) disparaît.
//
// Logique pure : aucune dépendance au Durable Object.

import type { ChoiceGroup, Scene } from "./scene";

/** Plus de sièges que de joueurs raisonnables à une table de jeu narratif. */
export const SEAT_KEYS = ["J1", "J2", "J3", "J4", "J5", "J6", "J7", "J8"] as const;
export type SeatKey = (typeof SEAT_KEYS)[number];

/** Siège de chaque personnage, par clé d'état (character_id). */
export type SeatMap = Record<string, SeatKey>;

/** Un personnage de la table, tel que le serveur le désigne. */
export interface SeatedCharacter {
  /** Clé d'état du personnage (character_id, ou @solo). */
  key: string;
  seat: SeatKey | null;
  name: string | null;
}

/**
 * Donne un siège à chaque personnage qui n'en a pas. Un siège déjà donné ne
 * change JAMAIS : l'historique du MJ (ses appels scene_update passés) parle de
 * J2, et J2 doit rester la même personne d'un bout à l'autre de la partie.
 * Quand tous les sièges ont servi, on reprend celui d'un personnage qui n'est
 * plus à la table.
 */
export function assignSeats(
  current: SeatMap,
  keys: string[],
): { seats: SeatMap; changed: boolean } {
  const seats: SeatMap = { ...current };
  let changed = false;
  for (const key of keys) {
    if (seats[key]) continue;
    const taken = new Set(Object.values(seats));
    let free: SeatKey | undefined = SEAT_KEYS.find((s) => !taken.has(s));
    if (!free) {
      const absent = Object.entries(seats).find(([k]) => !keys.includes(k));
      if (!absent) continue; // table pleine : ce personnage reste sans siège
      free = absent[1];
      delete seats[absent[0]];
    }
    seats[key] = free;
    changed = true;
  }
  return { seats, changed };
}

/** Normalise un nom pour une comparaison exacte (casse, accents, espaces). */
function norme(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Personnage désigné par le MJ, ou null. La clé de siège fait foi (« J2 »,
 * « j2 », « J2 — Yuna ») ; à défaut, un nom EXACT, pour les parties commencées
 * avant les sièges dont l'historique parle encore par noms. Aucun
 * rapprochement approximatif : se tromper de joueur est pire que de rendre la
 * main au personnage qui vient d'agir.
 */
export function resolveSeat(
  value: string | null | undefined,
  roster: SeatedCharacter[],
): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  const m = /^j\s*(\d)\b/i.exec(v);
  if (m) {
    const seat = `J${m[1]}`;
    const found = roster.find((r) => r.seat === seat);
    if (found) return found.key;
  }
  const wanted = norme(v);
  const byName = roster.filter((r) => r.name && norme(r.name) === wanted);
  return byName.length === 1 ? byName[0].key : null;
}

/** Libellé du personnage pour le MJ : « [J2] Yuna Thao ». */
export function seatLabel(seat: SeatKey | null | undefined, name: string | null): string {
  const nom = name ?? "Personnage";
  return seat ? `[${seat}] ${nom}` : nom;
}

/** Un groupe d'options, rattaché à son personnage. */
export interface SeatedChoiceGroup extends ChoiceGroup {
  /** Clé d'état du personnage visé ; null quand le groupe vaut pour tous. */
  character_id: string | null;
}

/** La scène telle que les joueurs la reçoivent : des noms et des ids, pas de sièges. */
export interface SeatedScene extends Omit<Scene, "choices" | "roll"> {
  choices: SeatedChoiceGroup[];
  roll: (NonNullable<Scene["roll"]> & { character_id: string | null }) | null;
}

type Who = { character: string | null; character_id: string | null };

/**
 * Traduit les sièges de la scène pour l'affichage : chaque groupe d'options
 * et le jet portent le NOM (que l'ancien front sait lire) et le character_id
 * (que le nouveau route sans rien deviner). Un siège inconnu laisse le groupe
 * à tout le monde plutôt que de le donner à quelqu'un d'autre.
 */
export function seatScene(scene: Scene, roster: SeatedCharacter[]): SeatedScene {
  const who = (value: string | null): Who => {
    const key = resolveSeat(value, roster);
    const found = key ? roster.find((r) => r.key === key) : undefined;
    return { character: found?.name ?? null, character_id: key };
  };
  const mode = scene.patch.turn_mode;
  return {
    ...scene,
    choices: scene.choices.map((g) => ({ ...g, ...who(g.character) })),
    roll: scene.roll ? { ...scene.roll, ...who(scene.roll.character) } : null,
    patch: {
      ...scene.patch,
      souffle: scene.patch.souffle.map((x) => ({ ...x, ...who(x.character) })),
      skills: scene.patch.skills.map((x) => ({ ...x, ...who(x.character) })),
      turn_mode: mode
        ? {
            ...mode,
            order: mode.order
              .map((qui) => who(qui).character)
              .filter((n): n is string => n !== null),
          }
        : null,
    },
  };
}
