// Libellés et calculs des jets, côté affichage (miroir de apps/api/src/sessions/rules.ts).

import type { Difficulty, RollOutcome, RollRequest, Stance } from "../api";

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: "Facile", normal: "Normale", hard: "Difficile" };
export const THRESHOLD: Record<Difficulty, number> = { easy: 3, normal: 4, hard: 5 };
export const STANCE_LABEL: Record<Stance, string> = {
  advantage: "Avantage",
  neutral: "",
  disadvantage: "Désavantage",
};
export const BONUS_LABEL: Record<string, string> = {
  temperament: "tempérament",
  ability: "capacité",
  skill: "compétence",
  souffle: "souffle",
  weakness: "faiblesse",
};
export const OUTCOME_LABEL: Record<RollOutcome, string> = {
  critical_failure: "Échec critique",
  failure: "Échec",
  success: "Réussite",
  critical_success: "Réussite critique",
};

/** Taille de la poignée : 1 + bonus de fiche + 1 dé de posture, entre 1 et 4. */
export function poolSize(r: RollRequest): number {
  const extra = r.stance === "neutral" ? 0 : 1;
  return Math.min(4, Math.max(1, 1 + r.bonus_dice + extra));
}
