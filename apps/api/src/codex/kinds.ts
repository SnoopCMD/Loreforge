// Types d'entrées du codex et leurs champs propres.
//
// Source unique : l'API renvoie ces définitions avec le codex, le front s'en
// sert pour construire les fiches, et l'extraction IA pour son schéma JSON.
// Un champ vide est une « zone floue » que l'auteur peut remplir : la
// complétude d'une fiche se calcule sans IA à partir de ces champs.

export type CodexKind =
  | "location"
  | "character"
  | "faction"
  | "item"
  | "quest"
  | "concept"
  | "rule";

export type FieldType = "text" | "list";

export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
  /** Aide affichée sous le champ, et consigne pour l'extraction. */
  hint: string;
}

export interface KindSpec {
  kind: CodexKind;
  label: string;
  plural: string;
  fields: FieldSpec[];
}

export const KINDS: KindSpec[] = [
  {
    kind: "location",
    label: "Lieu",
    plural: "Lieux",
    fields: [
      { key: "ambiance", label: "Ambiance", type: "text", hint: "Ce qu'on voit, entend, sent en arrivant." },
      { key: "details", label: "Détails remarquables", type: "list", hint: "Éléments avec lesquels on peut interagir." },
      { key: "dangers", label: "Dangers", type: "text", hint: "Ce qui menace qui s'y aventure." },
    ],
  },
  {
    kind: "character",
    label: "Personnage",
    plural: "Personnages",
    fields: [
      { key: "role", label: "Rôle", type: "text", hint: "Sa place dans le monde (métier, titre, fonction)." },
      { key: "appearance", label: "Apparence", type: "text", hint: "Ce qu'on remarque au premier regard." },
      { key: "motivation", label: "Motivation", type: "text", hint: "Ce qu'il ou elle veut, et pourquoi." },
      { key: "voice", label: "Voix", type: "text", hint: "Façon de parler, tics, registre." },
      { key: "secret", label: "Secret", type: "text", hint: "Ce que les joueurs ne savent pas encore." },
    ],
  },
  {
    kind: "faction",
    label: "Faction",
    plural: "Factions",
    fields: [
      { key: "goal", label: "But", type: "text", hint: "Ce que le groupe cherche à obtenir." },
      { key: "methods", label: "Méthodes", type: "text", hint: "Comment il agit." },
      { key: "resources", label: "Ressources", type: "list", hint: "Ce sur quoi il peut compter." },
    ],
  },
  {
    kind: "item",
    label: "Objet",
    plural: "Objets",
    fields: [
      { key: "properties", label: "Propriétés", type: "list", hint: "Ce que l'objet permet ou change." },
      { key: "origin", label: "Origine", type: "text", hint: "D'où il vient, qui l'a créé." },
    ],
  },
  {
    // Trame (R5) : quête, intrigue ou conflit — un scénario jouable. Le type
    // garde sa clé historique « quest » (fiches, journal, « Jouer ici »).
    kind: "quest",
    label: "Trame",
    plural: "Trames",
    fields: [
      { key: "stakes", label: "Enjeu", type: "text", hint: "Ce qui est en jeu, ce qui arrive si personne n'agit." },
      { key: "hook", label: "Déclencheur", type: "text", hint: "Ce qui lance l'histoire, comment les personnages y entrent." },
      { key: "objectives", label: "Étapes", type: "list", hint: "Les temps forts, dans l'ordre." },
      { key: "outcomes", label: "Issues possibles", type: "list", hint: "Comment ça peut finir." },
      { key: "rewards", label: "Récompenses", type: "text", hint: "Ce que la réussite apporte." },
    ],
  },
  {
    kind: "concept",
    label: "Concept",
    plural: "Concepts",
    fields: [
      { key: "implications", label: "Conséquences", type: "text", hint: "Ce que ce concept change dans la vie du monde." },
    ],
  },
  {
    kind: "rule",
    label: "Règle",
    plural: "Règles",
    fields: [
      { key: "mechanic", label: "Fonctionnement", type: "text", hint: "Comment la règle s'applique en jeu." },
      { key: "limits", label: "Limites", type: "text", hint: "Ce qu'elle ne permet pas, ou son prix." },
    ],
  },
];

const KIND_SET = new Set<string>(KINDS.map((k) => k.kind));

export function isCodexKind(value: unknown): value is CodexKind {
  return typeof value === "string" && KIND_SET.has(value);
}

export function kindSpec(kind: CodexKind): KindSpec {
  return KINDS.find((k) => k.kind === kind)!;
}

export const MAX_NAME = 120;
export const MAX_SUMMARY = 600;
export const MAX_BODY = 40_000;
const MAX_FIELD_TEXT = 2000;
const MAX_LIST_ITEMS = 20;
const MAX_LIST_ITEM = 300;
const MAX_ALIASES = 10;

export type FieldValues = Record<string, string | string[]>;

/**
 * Ne garde que les champs connus du type, nettoyés et bornés. Les valeurs
 * vides disparaissent : un champ absent est une zone floue.
 */
export function cleanFields(kind: CodexKind, raw: unknown): FieldValues {
  const out: FieldValues = {};
  if (!raw || typeof raw !== "object") return out;
  const src = raw as Record<string, unknown>;
  for (const field of kindSpec(kind).fields) {
    const value = src[field.key];
    if (field.type === "text") {
      if (typeof value !== "string") continue;
      const text = value.trim().slice(0, MAX_FIELD_TEXT);
      if (text) out[field.key] = text;
    } else {
      const items = Array.isArray(value) ? value : typeof value === "string" ? value.split("\n") : [];
      const list = items
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim().slice(0, MAX_LIST_ITEM))
        .filter(Boolean)
        .slice(0, MAX_LIST_ITEMS);
      if (list.length) out[field.key] = list;
    }
  }
  return out;
}

export function cleanAliases(raw: unknown, name: string): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set([name.toLowerCase()]);
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const alias = v.trim().slice(0, MAX_NAME);
    if (!alias || seen.has(alias.toLowerCase())) continue;
    seen.add(alias.toLowerCase());
    out.push(alias);
    if (out.length >= MAX_ALIASES) break;
  }
  return out;
}

/** Part des champs du type remplis, de 0 à 1 (résumé compris). */
export function completeness(kind: CodexKind, summary: string, fields: FieldValues): number {
  const spec = kindSpec(kind).fields;
  const filled = spec.filter((f) => f.key in fields).length + (summary.trim() ? 1 : 0);
  return filled / (spec.length + 1);
}
