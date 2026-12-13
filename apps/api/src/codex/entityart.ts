// Images générées pour les fiches du codex (R5, galerie d'assets) : un
// portrait pour un personnage, un décor pour un lieu, un objet sur fond
// neutre… L'auteur déclenche la génération fiche par fiche et voit l'image
// avant de la garder. Le style visuel de l'univers (réglé dans la galerie)
// s'applique à toutes.

import type { CodexKind, FieldValues } from "./kinds";
import { cleanArtStyle } from "./mappaint";

export interface EntityArtInput {
  kind: CodexKind;
  name: string;
  summary: string;
  body_md: string;
  fields: FieldValues;
}

/** Cadrage et format de l'image selon le type de fiche. */
const FRAMING: Record<CodexKind, { lead: string; width: number; height: number }> = {
  character: {
    lead: "Character portrait, head and shoulders, facing the viewer, expressive face, soft background",
    width: 768,
    height: 1024,
  },
  location: { lead: "Wide establishing view of a place, no people in the foreground", width: 1344, height: 768 },
  item: { lead: "A single object, centred, studio-lit on a plain neutral background", width: 1024, height: 1024 },
  faction: { lead: "Emblem of a faction: a banner or heraldic sigil, centred, symmetrical", width: 1024, height: 1024 },
  quest: { lead: "Evocative key art for a story, one striking scene", width: 1344, height: 768 },
  concept: { lead: "Evocative illustration of an idea of this world", width: 1344, height: 768 },
  rule: { lead: "Evocative illustration of an idea of this world", width: 1344, height: 768 },
};

/** Champs qui décrivent ce qu'on VOIT (le secret d'un PNJ n'aide pas l'image). */
const VISUAL_FIELDS: Partial<Record<CodexKind, string[]>> = {
  character: ["appearance", "role"],
  location: ["ambiance", "details"],
  item: ["properties", "origin"],
  faction: ["goal", "methods"],
};

const DEFAULT_STYLE = "detailed painterly illustration, rich lighting, cohesive muted palette";

export function entityImageSize(kind: CodexKind): { width: number; height: number } {
  const f = FRAMING[kind] ?? FRAMING.concept;
  return { width: f.width, height: f.height };
}

function fieldText(v: unknown): string {
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string").join(", ");
  return typeof v === "string" ? v : "";
}

/** Premières phrases du texte libre, sans balisage Markdown. */
function excerpt(md: string, max: number): string {
  const plain = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`[\]()|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const dot = cut.lastIndexOf(". ");
  return (dot > max * 0.5 ? cut.slice(0, dot + 1) : cut).trim();
}

export function buildEntityImagePrompt(entry: EntityArtInput, world: { title: string; artStyle?: string | null }): string {
  const framing = FRAMING[entry.kind] ?? FRAMING.concept;
  const style = cleanArtStyle(world.artStyle) || DEFAULT_STYLE;
  const parts = [`${framing.lead}.`, `Subject: ${entry.name.slice(0, 100)}.`];
  if (entry.summary.trim()) parts.push(entry.summary.trim().slice(0, 400));
  for (const key of VISUAL_FIELDS[entry.kind] ?? []) {
    const text = fieldText(entry.fields[key]).trim();
    if (text) parts.push(text.slice(0, 300));
  }
  const more = excerpt(entry.body_md, 500);
  if (more) parts.push(more);
  parts.push(`From the world "${world.title.slice(0, 80)}".`);
  parts.push(`Visual style: ${style}.`);
  parts.push("No text, no letters, no captions, no watermark, no frame.");
  // Le modèle lit le français ; on garde le texte de l'auteur tel quel.
  return parts.join(" ").slice(0, 2000);
}
