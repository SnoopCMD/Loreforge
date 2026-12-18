// Livre de la partie : logique pure (titres, découpage proposé par le MJ).
import type { BookEntry } from "./prompt";

/** Un chapitre tel que D1 le garde (session_chapters). */
export interface ChapterRow {
  chapter_index: number;
  title: string;
  /** [turn_start, turn_end[ : indices des entrées `turn:` du DO. */
  turn_start: number;
  turn_end: number;
  text_md: string | null;
  written_at: number | null;
}

/** Plafond de sortie d'un chapitre : la narration entière, réécrite. */
export const MAX_CHAPTER_TOKENS = 64000;

/** Titre nettoyé (une ligne, 120 caractères), ou null s'il est inutilisable. */
export function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.replace(/\s+/g, " ").trim().slice(0, 120);
  return title || null;
}

/** Les derniers ~`max` caractères d'un texte, coupés à un début de paragraphe. */
export function tailOf(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(-max);
  const para = slice.indexOf("\n\n");
  return (para >= 0 && para < max / 2 ? slice.slice(para + 2) : slice).trim();
}

/**
 * Découpage proposé par le modèle → coupures sûres : croissantes, dans la
 * plage, chacune juste après une entrée du MJ (une coupe après le joueur
 * glisse à la réponse qui suit). Les numéros inconnus sont ramenés à
 * l'entrée existante qui précède.
 */
export function normalizePlan(
  plan: Array<{ end_after: number; title: string }>,
  entries: BookEntry[],
  from: number,
  total: number,
  /** Numéro du premier chapitre proposé (une suite continue le tome précédent). */
  firstNumber = 1,
): Array<{ turn_start: number; turn_end: number; title: string }> {
  if (entries.length === 0) return [];
  const out: Array<{ turn_start: number; turn_end: number; title: string }> = [];
  let start = from;
  const sorted = [...plan]
    .filter((p) => Number.isInteger(p.end_after))
    .sort((a, b) => a.end_after - b.end_after);
  for (const p of sorted) {
    // Position de l'entrée visée (ou de la dernière avant elle).
    let pos = -1;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].index <= p.end_after) pos = i;
      else break;
    }
    if (pos < 0) continue;
    while (pos < entries.length && entries[pos].role !== "assistant") pos++;
    if (pos >= entries.length) continue;
    const end = Math.min(total, entries[pos].index + 1);
    if (end <= start) continue;
    out.push({
      turn_start: start,
      turn_end: end,
      title: cleanTitle(p.title) ?? `Chapitre ${firstNumber + out.length}`,
    });
    start = end;
  }
  return out;
}
