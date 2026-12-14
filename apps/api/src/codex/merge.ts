// Fusion de fiches du codex (R5) : l'extraction crée souvent plusieurs fiches
// pour une même chose (« Serpent Rouge » et « Clan du Serpent Rouge »).
// La fusion est déterministe : rien n'est réécrit, tout est gardé — les autres
// noms deviennent des alias, les textes distincts s'ajoutent les uns aux autres.

import {
  cleanAliases,
  cleanFields,
  kindSpec,
  MAX_BODY,
  MAX_SUMMARY,
  type CodexKind,
  type FieldValues,
} from "./kinds";
import type { EntryRow } from "./db";

export const MAX_MERGE = 10;

function parse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Valeurs non vides, sans doublon (casse et espaces ignorés), dans l'ordre. */
function distinct(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const t = v.trim();
    if (!t || seen.has(norm(t))) continue;
    // Un texte déjà contenu dans un autre n'ajoute rien.
    if (out.some((o) => norm(o).includes(norm(t)))) continue;
    for (let i = out.length - 1; i >= 0; i--) if (norm(t).includes(norm(out[i]))) out.splice(i, 1);
    seen.add(norm(t));
    out.push(t);
  }
  return out;
}

export interface MergeOptions {
  /** Nom final ; par défaut celui de la fiche gardée. */
  name?: string;
  /** Type final ; par défaut celui de la fiche gardée. */
  kind?: CodexKind;
}

/**
 * Fusionne `rows` dans la fiche `intoId` (qui doit en faire partie).
 * Renvoie la ligne résultante, à enregistrer sous l'id de la fiche gardée.
 */
export function mergeRows(rows: EntryRow[], intoId: string, opts: MergeOptions = {}, now = Date.now()): EntryRow {
  const target = rows.find((r) => r.id === intoId);
  if (!target) throw new Error("merge target missing");
  // La fiche gardée d'abord : ses valeurs priment, les autres complètent.
  const ordered = [target, ...rows.filter((r) => r.id !== intoId)];
  const kind = opts.kind ?? target.kind;
  const name = opts.name?.trim() || target.name;

  const aliases = cleanAliases(
    ordered.flatMap((r) => [r.name, ...parse<string[]>(r.aliases_json, [])]),
    name,
  );

  // Résumé : celui de la fiche gardée (ou le premier non vide) ; les autres
  // résumés, s'ils disent autre chose, passent en tête du texte.
  const summaries = distinct(ordered.map((r) => r.summary));
  const summary = (summaries[0] ?? "").slice(0, MAX_SUMMARY);
  const body = distinct([...summaries.slice(1), ...ordered.map((r) => r.body_md)])
    .join("\n\n")
    .slice(0, MAX_BODY);

  // Champs : textes distincts mis bout à bout, listes réunies. Les champs
  // propres à un autre type passent dans le texte plutôt que de se perdre.
  const spec = kindSpec(kind).fields;
  const all = ordered.map((r) => ({ kind: r.kind, fields: parse<FieldValues>(r.fields_json, {}) }));
  const fields: FieldValues = {};
  for (const f of spec) {
    const values = all.flatMap((a) => {
      const v = a.fields[f.key];
      return v === undefined ? [] : Array.isArray(v) ? v : [v];
    });
    if (!values.length) continue;
    fields[f.key] = f.type === "list" ? distinct(values) : distinct(values).join("\n\n");
  }
  const known = new Set(spec.map((f) => f.key));
  const stray: string[] = [];
  for (const a of all) {
    for (const f of kindSpec(a.kind).fields) {
      const v = a.fields[f.key];
      if (known.has(f.key) || v === undefined) continue;
      const text = Array.isArray(v) ? v.map((x) => `- ${x}`).join("\n") : v;
      if (text.trim()) stray.push(`**${f.label}** — ${text}`);
    }
  }
  const bodyMd = distinct([body, ...stray]).join("\n\n").slice(0, MAX_BODY);

  const withImage = ordered.find((r) => r.image_r2_key);
  const withPos = ordered.find((r) => typeof r.map_x === "number" && typeof r.map_y === "number");

  return {
    ...target,
    kind,
    name,
    aliases_json: JSON.stringify(aliases),
    summary,
    body_md: bodyMd,
    fields_json: JSON.stringify(cleanFields(kind, fields)),
    image_r2_key: withImage?.image_r2_key ?? null,
    image_content_type: withImage?.image_content_type ?? null,
    map_x: kind === "location" ? (withPos?.map_x ?? null) : null,
    map_y: kind === "location" ? (withPos?.map_y ?? null) : null,
    // Une fiche déjà validée reste validée ; des brouillons restent à valider.
    status: ordered.some((r) => r.status === "canon") ? "canon" : "draft",
    source_section_id: ordered.find((r) => r.source_section_id)?.source_section_id ?? null,
    updated_at: now,
  };
}
