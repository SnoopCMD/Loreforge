// Boîte « À faire » de l'atelier (R5) : outils purs, sans IA.
//
// - matchEntries : relie un texte (invention de partie, réponse à une zone
//   floue, retour d'auteur) aux fiches qu'il nomme, par nom ou alias ;
// - gapsOf : les zones floues d'une fiche, calculées depuis sa complétude
//   (champs vides, pas d'image, lieu absent de la carte).

import type { CodexEntry, CodexKindSpec } from "../api";

/** Minuscules, sans accents ni ponctuation, espaces simples, bordé d'espaces. */
function fold(s: string): string {
  return ` ${s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

// Articles et mots trop courts : « Le Gué gris » doit aussi se reconnaître
// à « gué gris », mais pas à « le ».
const LEADING = /^ (le|la|les|l|un|une|des|du|de|d) /;

function needles(e: CodexEntry): string[] {
  const out = new Set<string>();
  for (const raw of [e.name, ...e.aliases]) {
    const f = fold(raw);
    if (f.trim().length >= 3) out.add(f);
    const bare = f.replace(LEADING, " ");
    if (bare !== f && bare.trim().length >= 4) out.add(bare);
  }
  return [...out];
}

/**
 * Fiches nommées dans le texte, dans l'ordre où il les cite : le sujet vient
 * d'ordinaire en tête (« Maëlle Varn porte la clé de la Tour de Vaux »). C'est
 * la première qu'on propose de rattacher ; à égalité, le nom le plus long.
 */
export function matchEntries(text: string, entries: CodexEntry[]): CodexEntry[] {
  const hay = fold(text);
  const hits: Array<{ e: CodexEntry; at: number; len: number }> = [];
  for (const e of entries) {
    let at = Infinity;
    let len = 0;
    for (const n of needles(e)) {
      const i = hay.indexOf(n);
      if (i >= 0 && (i < at || (i === at && n.length > len))) [at, len] = [i, n.length];
    }
    if (len) hits.push({ e, at, len });
  }
  return hits.sort((a, b) => a.at - b.at || b.len - a.len).map((h) => h.e);
}

export interface Gap {
  /** Clé du champ à remplir, ou « image » / « map » / « summary ». */
  key: string;
  label: string;
}

const WITH_IMAGE = new Set(["character", "location", "faction", "item"]);

/** Ce qu'il manque à une fiche, dans l'ordre où la fiche le présente. */
export function gapsOf(entry: CodexEntry, kinds: CodexKindSpec[], hasMap: boolean): Gap[] {
  const gaps: Gap[] = [];
  if (!entry.summary.trim()) gaps.push({ key: "summary", label: "Résumé" });
  const spec = kinds.find((k) => k.kind === entry.kind);
  for (const f of spec?.fields ?? []) {
    const v = entry.fields[f.key];
    const filled = Array.isArray(v) ? v.some((x) => x.trim()) : !!v?.trim();
    if (!filled) gaps.push({ key: f.key, label: f.label });
  }
  if (WITH_IMAGE.has(entry.kind) && !entry.image_url) gaps.push({ key: "image", label: "Image" });
  if (hasMap && entry.kind === "location" && !entry.map_pos) gaps.push({ key: "map", label: "Place sur la carte" });
  return gaps;
}
