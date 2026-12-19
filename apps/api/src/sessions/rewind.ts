// Retour en arrière dans une partie solo — geste d'administration, jamais
// offert au joueur (assumer ses choix fait partie du jeu de rôle).
//
// Les tours retirés emportent ce qu'ils avaient changé. L'état n'est pas
// photographié à chaque tour, mais chaque tour du MJ garde son scene_update :
// on défait donc ses effets (faits, Souffle, compétences, journal, inventions)
// à partir de ce patch. Tout est pur ici ; le DO lit et écrit le stockage.

import { normalizeScene, type Scene } from "./scene";
import { applySkillUpdate, applySouffleDelta, type GameState, type SkillEntry } from "./rules";
import type { Journal } from "./journal";

export interface RewindTurn {
  role: "user" | "assistant";
  scene?: { id: string; input: unknown };
}

export interface RewindInput {
  state: GameState;
  journal: Journal;
  inventions: Array<{ turn: number }>;
  /** Tous les tours stockés, dans l'ordre. */
  turns: RewindTurn[];
  /** Nombre de tours stockés à garder (pair : chaque échange compte deux tours). */
  keep: number;
  /** Clé d'état du personnage joué (solo). */
  characterKey: string;
  /** Compétences du personnage au début de la partie (celles de sa fiche). */
  initialSkills: SkillEntry[];
}

export type RewindResult =
  | {
      ok: true;
      state: GameState;
      journal: Journal;
      inventions: Array<{ turn: number }>;
      /** Dernière scène gardée, pour rétablir l'écran de scène. */
      lastScene: Scene | null;
      /** Tour de narration (1, 2…) auquel la partie revient. */
      turn: number;
    }
  | { ok: false; error: string };

const sceneOf = (t: RewindTurn): Scene | null =>
  t.role === "assistant" && t.scene ? normalizeScene(t.scene.input) : null;

export function rewind(input: RewindInput): RewindResult {
  const { turns, keep } = input;
  if (!Number.isInteger(keep) || keep < 2 || keep % 2 !== 0) return { ok: false, error: "invalid_keep" };
  if (keep >= turns.length) return { ok: false, error: "nothing_to_rewind" };
  if (turns[keep - 1]?.role !== "assistant") return { ok: false, error: "not_a_turn_end" };

  const kept = turns.slice(0, keep).map(sceneOf).filter((s): s is Scene => s !== null);
  const removed = turns.slice(keep).map(sceneOf).filter((s): s is Scene => s !== null);
  const lastScene = sceneOf(turns[keep - 1]);
  // Un jet en suspens ne se reconstruit pas hors du tour (sa poignée de dés
  // dépend de la fiche au moment de la demande) : on revient à un tour ouvert.
  if (lastScene?.roll) return { ok: false, error: "rewind_onto_roll" };

  const turn = keep / 2;
  const state: GameState = structuredClone(input.state);
  state.turn_count = turn;

  // Faits : ceux qu'un tour retiré avait posés, sauf si un tour gardé les a aussi.
  const keptFacts = new Set(kept.flatMap((s) => s.patch.facts.map((f) => f.trim())));
  const removedFacts = new Set(
    removed.flatMap((s) => s.patch.facts.map((f) => f.trim())).filter((f) => !keptFacts.has(f)),
  );
  state.facts = state.facts.filter((f) => !removedFacts.has(f.trim()));

  const pj = state.characters[input.characterKey];
  if (pj) {
    // Souffle : les variations des tours retirés, rendues.
    for (const s of removed) {
      for (const d of s.patch.souffle) pj.souffle = applySouffleDelta(pj.souffle, -d.delta);
    }
    // Compétences : celles du début de partie, puis celles des tours gardés.
    const skills: SkillEntry[] = structuredClone(input.initialSkills);
    for (const s of kept) {
      for (const k of s.patch.skills) applySkillUpdate(skills, k.name, k.tier, k.note || undefined);
    }
    pj.skills = skills;
    // Aucun jet en suspens ni jet récent à rapporter : ils appartenaient aux
    // tours retirés.
    pj.pending_roll = null;
    delete pj.pending_roll_final;
    pj.last_roll = null;
  }

  // Journal : ce qui est apparu après le point de retour disparaît. Une quête
  // plus ancienne mise à jour depuis garde son dernier état connu.
  const j = input.journal;
  const journal: Journal = {
    ...j,
    places: j.places.filter((p) => p.first_turn <= turn),
    people: j.people.filter((p) => p.first_turn <= turn),
    quests: j.quests.filter((q) => q.first_turn <= turn),
    items: j.items.filter((i) => i.first_turn <= turn),
  };

  return {
    ok: true,
    state,
    journal,
    inventions: input.inventions.filter((i) => i.turn <= turn),
    lastScene,
    turn,
  };
}
