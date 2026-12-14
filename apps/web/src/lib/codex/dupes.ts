// Doublons probables du codex : l'extraction crée parfois plusieurs fiches pour
// une même chose (« Serpent Rouge » et « Clan du Serpent Rouge »). Repérage par
// les mots qui comptent dans le nom, sans IA : à l'auteur de trancher.

import type { CodexEntry } from "../api";

const STOP = new Set([
  "le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "et", "ou", "en", "au", "aux", "a", "the", "of",
  "clan", "ordre", "groupe", "famille", "maison", "ville", "cite", "royaume", "empire",
]);

/** Mots significatifs d'un nom, sans accents ni pluriel. */
export function nameWords(name: string): Set<string> {
  const words = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 ? w.replace(/(es|s|x)$/, "").replace(/e$/, "") : w));
  return new Set(words);
}

function similar(a: Set<string>, b: Set<string>): boolean {
  if (!a.size || !b.size) return false;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  if (!common) return false;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  // L'un contient l'autre (« Serpent Rouge » ⊂ « Clan du Serpent Rouge »),
  // ou ils partagent au moins la moitié de leurs mots. Un seul mot en commun
  // ne suffit pas (« Les Gardiens » et « Gardien mort » sont deux choses).
  if (common === 1) return small.size === 1 && big.size === 1;
  return common === small.size || common / big.size >= 0.5;
}

/**
 * Groupes de fiches qui semblent désigner la même chose. Seuls les groupes
 * qui touchent un brouillon remontent : les fiches validées ont été vues.
 */
export function findDupes(entries: CodexEntry[]): CodexEntry[][] {
  const words = entries.map((e) => [e.name, ...e.aliases].map(nameWords));
  const parent = entries.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (words[i].some((a) => words[j].some((b) => similar(a, b)))) parent[root(j)] = root(i);
    }
  }
  const groups = new Map<number, CodexEntry[]>();
  entries.forEach((e, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), e]));
  return [...groups.values()].filter((g) => g.length > 1 && g.length <= 10 && g.some((e) => e.status === "draft"));
}
