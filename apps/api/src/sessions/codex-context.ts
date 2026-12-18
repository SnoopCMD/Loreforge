// Refonte R2.2 — le codex dans le contexte du MJ.
//
// Le canon reste la source de vérité du prompt système. Le codex s'y ajoute
// de deux façons :
// - un INDEX des noms officiels (avec alias et résumé), dans le prompt système
//   mis en cache : le MJ nomme lieux et PNJ comme le codex, ce qui permet de
//   relier sa scène aux fiches (portraits, décors, journal) ;
// - les FICHES COMPLÈTES du lieu et des PNJ de la scène en cours, dans le
//   contexte volatile du tour : elles changent avec la scène, jamais stockées.
//
// Tout ici est pur : le DO lit les lignes D1 et appelle ces fonctions.

import type { EntryRow } from "../codex/db";
import { cleanAliases, kindSpec, KINDS, type CodexKind, type FieldValues } from "../codex/kinds";
import type { Scene } from "./scene";

export interface CodexEntry {
  id: string;
  kind: CodexKind;
  name: string;
  aliases: string[];
  summary: string;
  body: string;
  fields: FieldValues;
  /** Ce que montre l'image de la fiche, décrit par le modèle ; vide sinon. */
  imageDescription?: string;
}

/** Entité nommée par la scène, reliée à sa fiche quand le codex la connaît. */
export interface EntityRef {
  name: string;
  id: string | null;
  kind: CodexKind | null;
}

export interface SceneRefs {
  location: EntityRef | null;
  present: EntityRef[];
}

// Un index trop long noierait le canon : au-delà, les résumés sautent
// d'abord, puis la liste est coupée.
const MAX_INDEX_CHARS = 16_000;
const MAX_INDEX_SUMMARY = 140;
// Fiches de scène : le lieu et quelques PNJ, chacune bornée.
const MAX_SCENE_SHEETS = 6;
const MAX_SHEET_BODY = 1200;
const MAX_IMAGE_DESCRIPTION = 900;

export function toCodexEntry(row: EntryRow): CodexEntry {
  const parse = (raw: string, fallback: unknown) => {
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  };
  const fields = parse(row.fields_json, {});
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    aliases: cleanAliases(parse(row.aliases_json, []), row.name),
    summary: row.summary,
    body: row.body_md,
    fields: fields && typeof fields === "object" && !Array.isArray(fields) ? (fields as FieldValues) : {},
    // La description ne vaut que pour l'image qu'elle décrit : une image
    // remplacée attend la sienne plutôt que d'hériter d'une description fausse.
    imageDescription:
      row.image_r2_key && row.image_described_key === row.image_r2_key
        ? (row.image_description ?? "").trim()
        : "",
  };
}

/** Clé de comparaison : casse, accents, articles et ponctuation ignorés. */
export function nameKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[’'`]/g, " ")
    .replace(/^\s*(le|la|les|l|un|une|des|du|de|the)\s+/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Index nom/alias → entrée. Le premier arrivé garde un nom partagé. */
export function buildLookup(entries: CodexEntry[]): Map<string, CodexEntry> {
  const lookup = new Map<string, CodexEntry>();
  for (const entry of entries) {
    for (const name of [entry.name, ...entry.aliases]) {
      const key = nameKey(name);
      if (key && !lookup.has(key)) lookup.set(key, entry);
    }
  }
  return lookup;
}

// En deçà, un nom est trop court pour être cherché à l'intérieur d'un autre.
const MIN_PARTIAL_KEY = 3;

/**
 * Le MJ précise souvent : « Taverne du Gué, arrière-salle » pour la fiche
 * « Taverne du Gué », « Haro » pour « Haro Kenji ». À défaut de nom exact, on
 * accepte qu'un nom du codex soit contenu dans celui de la scène (en mots
 * entiers) ou l'inverse — parmi les seules entrées du type attendu, et
 * seulement si une seule correspond : un doute ne relie rien.
 */
function partialMatch(key: string, entries: CodexEntry[], kinds: CodexKind[]): CodexEntry | null {
  const padded = ` ${key} `;
  const found = new Set<CodexEntry>();
  for (const entry of entries) {
    if (!kinds.includes(entry.kind)) continue;
    for (const name of [entry.name, ...entry.aliases]) {
      const other = nameKey(name);
      if (other.length < MIN_PARTIAL_KEY || key.length < MIN_PARTIAL_KEY) continue;
      if (padded.includes(` ${other} `) || ` ${other} `.includes(padded)) found.add(entry);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

function resolve(
  lookup: Map<string, CodexEntry>,
  entries: CodexEntry[],
  name: string,
  kinds: CodexKind[],
): EntityRef {
  const key = nameKey(name);
  const entry = lookup.get(key) ?? partialMatch(key, entries, kinds);
  return { name, id: entry?.id ?? null, kind: entry?.kind ?? null };
}

/** Relie le lieu et les PNJ d'une scène à leurs fiches du codex. */
export function resolveSceneRefs(scene: Pick<Scene, "location" | "present">, entries: CodexEntry[]): SceneRefs {
  const lookup = buildLookup(entries);
  return {
    location: scene.location ? resolve(lookup, entries, scene.location, ["location"]) : null,
    present: scene.present.map((name) => resolve(lookup, entries, name, ["character", "faction"])),
  };
}

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1).trimEnd() + "…" : flat;
};

/**
 * Index du codex pour le prompt système. Stable tant que le codex ne bouge
 * pas (même ordre que la requête D1) : il vit dans le préfixe mis en cache.
 * Chaîne vide sans entrée : le prompt reste celui d'avant le codex.
 */
export function buildCodexIndex(entries: CodexEntry[]): string {
  if (entries.length === 0) return "";
  const render = (withSummary: boolean) =>
    KINDS.map((spec) => {
      const own = entries.filter((e) => e.kind === spec.kind);
      if (own.length === 0) return "";
      const lines = own.map((e) => {
        const aliases = e.aliases.length ? ` (aussi : ${e.aliases.join(", ")})` : "";
        const summary = withSummary && e.summary ? ` — ${oneLine(e.summary, MAX_INDEX_SUMMARY)}` : "";
        return `- ${e.name}${aliases}${summary}`;
      });
      return `${spec.plural} :\n${lines.join("\n")}`;
    })
      .filter(Boolean)
      .join("\n\n");
  let index = render(true);
  if (index.length > MAX_INDEX_CHARS) index = render(false);
  if (index.length > MAX_INDEX_CHARS) {
    index = index.slice(0, index.lastIndexOf("\n", MAX_INDEX_CHARS)) + "\n[... codex tronqué ...]";
  }
  return index;
}

function renderSheet(entry: CodexEntry): string {
  const spec = kindSpec(entry.kind);
  const lines = [`### ${entry.name} (${spec.label.toLowerCase()})`];
  if (entry.summary) lines.push(entry.summary.trim());
  for (const field of spec.fields) {
    const value = entry.fields[field.key];
    const shown = Array.isArray(value) ? value.filter(Boolean).join(", ") : (value ?? "").trim();
    if (shown) lines.push(`${field.label} : ${shown}`);
  }
  if (entry.body.trim()) lines.push(oneLine(entry.body, MAX_SHEET_BODY));
  if (entry.imageDescription) {
    lines.push(`D'après son image : ${oneLine(entry.imageDescription, MAX_IMAGE_DESCRIPTION)}`);
  }
  return lines.join("\n");
}

/**
 * Fiches du codex des personnages JOUEURS, retrouvées par leur nom. La fiche de
 * personnage, elle, est figée à la création de la partie ; celle du codex est
 * celle que l'auteur tient à jour (pouvoirs, maîtrise, apparence). Elle voyage
 * dans le contexte du tour, à chaque tour, donc toujours fraîche.
 */
export function buildPlayerSheets(names: string[], entries: CodexEntry[]): { text: string; ids: string[] } {
  const lookup = buildLookup(entries);
  const found = new Map<string, CodexEntry>();
  for (const name of names) {
    if (!name?.trim()) continue;
    const ref = resolve(lookup, entries, name, ["character"]);
    const entry = ref.id ? entries.find((e) => e.id === ref.id) : undefined;
    if (entry) found.set(entry.id, entry);
  }
  return { text: [...found.values()].map(renderSheet).join("\n\n"), ids: [...found.keys()] };
}

/**
 * Fiches complètes des entités reliées de la scène en cours : le lieu
 * d'abord, puis les PNJ. Chaîne vide si rien n'est relié.
 */
export function buildSceneSheets(
  refs: SceneRefs | null,
  entries: CodexEntry[],
  /** Fiches déjà données ailleurs (celles des joueurs) : pas de doublon. */
  skip: string[] = [],
): string {
  if (!refs) return "";
  const byId = new Map(entries.map((e) => [e.id, e]));
  const ids = [refs.location?.id, ...refs.present.map((p) => p.id)].filter(
    (id): id is string => Boolean(id) && !skip.includes(id!),
  );
  const sheets = [...new Set(ids)]
    .map((id) => byId.get(id))
    .filter((e): e is CodexEntry => Boolean(e))
    .slice(0, MAX_SCENE_SHEETS)
    .map(renderSheet);
  return sheets.join("\n\n");
}

/** Relie un nom isolé (quête, objet…) à sa fiche, parmi les types attendus. */
export function resolveName(entries: CodexEntry[], name: string, kinds: CodexKind[]): EntityRef {
  return resolve(buildLookup(entries), entries, name, kinds);
}
