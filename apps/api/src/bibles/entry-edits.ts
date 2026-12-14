// Fiches du codex suivant la bible (R5) : quand une modification de la bible
// change ce qu'on sait d'une entité, sa fiche (résumé, champs, alias) suit,
// dans le même plan relu par l'auteur. Le texte long reste dans la bible ; la
// fiche n'en garde que l'essentiel, réécrit champ par champ (jamais empilé).

import { cleanAliases, cleanFields, isCodexKind, kindSpec, KINDS, MAX_NAME, MAX_SUMMARY, type CodexKind, type FieldValues } from "../codex/kinds";
import type { EntryRow } from "../codex/db";

/** Proposition brute (modèle ou client). entry_id vide = nouvelle fiche. */
export interface EntryEdit {
  entry_id: string;
  kind: string;
  name: string;
  summary: string;
  fields: Array<{ key: string; value: string }>;
  aliases_add: string[];
  reason: string;
}

export interface FieldChange {
  key: string;
  label: string;
  old: string;
  new: string;
}

/** Proposition vérifiée, telle que montrée à l'auteur. */
export interface CheckedEntryEdit extends EntryEdit {
  entry_name: string;
  is_new: boolean;
  summary_old: string;
  changes: FieldChange[];
}

const MAX_ENTRY_EDITS = 12;
const MAX_PROMPT_ENTRIES = 40;

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function parse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const asText = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join("\n") : (v ?? ""));

/** Fiches nommées (nom ou alias) dans un texte, les plus tôt citées d'abord. */
export function entriesNamedIn(rows: EntryRow[], text: string): EntryRow[] {
  const hay = ` ${fold(text)} `;
  const hits: Array<{ r: EntryRow; at: number }> = [];
  for (const r of rows) {
    let at = Infinity;
    for (const n of [r.name, ...cleanAliases(parse<unknown>(r.aliases_json, []), r.name)]) {
      const k = fold(n);
      if (k.length < 3) continue;
      const i = hay.indexOf(` ${k} `);
      if (i >= 0 && i < at) at = i;
    }
    if (at < Infinity) hits.push({ r, at });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.r);
}

/** Les fiches telles que le modèle les lit, avec les clés de leurs champs. */
export function describeEntries(rows: EntryRow[], focus: string): string {
  const named = entriesNamedIn(rows, focus).slice(0, MAX_PROMPT_ENTRIES);
  const fieldKeys = KINDS.map((k) => `${k.kind} : ${k.fields.map((f) => `${f.key} (${f.label}${f.type === "list" ? ", liste" : ""})`).join(", ")}`).join("\n");
  const others = rows.filter((r) => !named.includes(r)).map((r) => r.name);
  const cards = named.length
    ? named
        .map((r) => {
          const fields = parse<FieldValues>(r.fields_json, {});
          const lines = kindSpec(r.kind).fields
            .filter((f) => fields[f.key] !== undefined)
            .map((f) => `  ${f.key} : ${asText(fields[f.key]).replace(/\n/g, " | ")}`);
          const aliases = cleanAliases(parse<unknown>(r.aliases_json, []), r.name);
          return [
            `[${r.id}] (${r.kind}) ${r.name}${aliases.length ? ` — alias : ${aliases.join(", ")}` : ""}${r.status === "draft" ? " — brouillon" : ""}`,
            `  résumé : ${r.summary.trim() || "(vide)"}`,
            ...lines,
          ].join("\n");
        })
        .join("\n")
    : "(aucune fiche nommée)";
  return `FICHES CONCERNÉES (identifiant entre crochets) :
${cards}
${others.length ? `\nAutres fiches existantes (ne pas en recréer) : ${others.slice(0, 200).join(", ")}\n` : ""}
Champs par type de fiche :
${fieldKeys}`;
}

export const ENTRY_RULES = `FICHES DU CODEX — elles résument la bible, entité par entité :
- Quand une modification change ce qu'on sait d'une entité qui a une fiche,
  ajoute au même finding une entrée "entry_updates" pour cette fiche : seuls
  les champs à changer, chacun RÉÉCRIT en entier (intègre l'ancien contenu,
  n'empile jamais), court (une à trois phrases ; une liste = un élément par
  ligne). "summary" = une phrase, vide s'il ne change pas.
- Une entité nouvelle et importante sans fiche (personnage, lieu, faction,
  objet, trame, concept) : "entry_id" vide, "kind" et "name" remplis.
- "aliases_add" : seulement un nouveau nom sous lequel l'entité est désignée.
- Ne touche pas une fiche que la modification ne concerne pas ; ne recopie
  pas la bible dans la fiche.`;

/** Nettoie les propositions venues du modèle ou du client. */
export function cleanEntryEdits(raw: unknown): EntryEdit[] {
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const out: EntryEdit[] = [];
  for (const item of raw.slice(0, MAX_ENTRY_EDITS * 2)) {
    const e = (item ?? {}) as Record<string, unknown>;
    const fields = Array.isArray(e.fields)
      ? e.fields
          .map((f) => (f ?? {}) as Record<string, unknown>)
          .map((f) => ({ key: str(f.key, 60), value: str(f.value, 4000) }))
          .filter((f) => f.key)
      : [];
    out.push({
      entry_id: str(e.entry_id, 100),
      kind: str(e.kind, 30),
      name: str(e.name, MAX_NAME),
      summary: str(e.summary, MAX_SUMMARY),
      fields,
      aliases_add: Array.isArray(e.aliases_add) ? e.aliases_add.map((a) => str(a, MAX_NAME)).filter(Boolean).slice(0, 5) : [],
      reason: str(e.reason, 400),
    });
    if (out.length >= MAX_ENTRY_EDITS) break;
  }
  return out;
}

/**
 * Vérifie les propositions contre les fiches actuelles : fiche connue (ou
 * nouvelle fiche d'un type valide, sans homonyme), champs du bon type, et au
 * moins un vrai changement. Renvoie l'aperçu (ancienne → nouvelle valeur).
 */
export function checkEntryEdits(rows: EntryRow[], edits: EntryEdit[]): CheckedEntryEdit[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const names = new Set(rows.flatMap((r) => [r.name, ...cleanAliases(parse<unknown>(r.aliases_json, []), r.name)].map(fold)));
  const out: CheckedEntryEdit[] = [];
  const seenNew = new Set<string>();
  const byName = new Map<string, EntryRow>();
  for (const r of rows) for (const n of [r.name, ...cleanAliases(parse<unknown>(r.aliases_json, []), r.name)]) byName.set(fold(n), r);
  for (const e of edits) {
    // Le modèle désigne parfois une fiche par son nom (sans identifiant, ou
    // avec un identifiant inventé) : on la rattache plutôt que de l'écarter.
    const named = e.name ? byName.get(fold(e.name)) : undefined;
    const row = (e.entry_id ? byId.get(e.entry_id) : undefined) ?? (named && (!e.kind || e.kind === named.kind) ? named : undefined);
    if (e.entry_id && !row) continue;
    let kind: CodexKind;
    if (row) kind = row.kind;
    else if (isCodexKind(e.kind) && e.name && !names.has(fold(e.name)) && !seenNew.has(fold(e.name))) {
      kind = e.kind;
      seenNew.add(fold(e.name));
    } else continue;

    const current = row ? parse<FieldValues>(row.fields_json, {}) : {};
    const changes: FieldChange[] = [];
    for (const f of kindSpec(kind).fields) {
      const prop = e.fields.find((x) => x.key === f.key);
      if (!prop) continue;
      const cleaned = cleanFields(kind, { [f.key]: prop.value })[f.key];
      const next = asText(cleaned);
      const old = asText(current[f.key]);
      if (next && next !== old) changes.push({ key: f.key, label: f.label, old, new: next });
    }
    const summaryOld = row?.summary ?? "";
    const summary = e.summary && e.summary !== summaryOld ? e.summary : "";
    const known = new Set(row ? [row.name, ...cleanAliases(parse<unknown>(row.aliases_json, []), row.name)].map(fold) : [fold(e.name)]);
    const aliases = e.aliases_add.filter((a) => !known.has(fold(a)) && !names.has(fold(a)));
    if (row && !changes.length && !summary && !aliases.length) continue;
    out.push({
      ...e,
      entry_id: row?.id ?? "",
      kind,
      name: row?.name ?? e.name,
      entry_name: row?.name ?? e.name,
      is_new: !row,
      summary,
      summary_old: summaryOld,
      aliases_add: aliases,
      fields: changes.map((c) => ({ key: c.key, value: c.new })),
      changes,
    });
  }
  return out;
}

/** Requêtes d'écriture des propositions retenues (fiches existantes et nouvelles). */
export function entryEditStatements(
  db: D1Database,
  bibleId: string,
  rows: EntryRow[],
  edits: CheckedEntryEdit[],
  now: number,
): { statements: D1PreparedStatement[]; touched: string[] } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const statements: D1PreparedStatement[] = [];
  const touched: string[] = [];
  let order = rows.length ? Math.max(...rows.map((r) => r.sort_order)) + 1 : 0;
  for (const e of edits) {
    const row = byId.get(e.entry_id);
    const kind = (row?.kind ?? e.kind) as CodexKind;
    const fields = { ...(row ? parse<FieldValues>(row.fields_json, {}) : {}) };
    for (const f of e.fields) fields[f.key] = f.value;
    const cleaned = cleanFields(kind, fields);
    if (row) {
      const aliases = cleanAliases([...cleanAliases(parse<unknown>(row.aliases_json, []), row.name), ...e.aliases_add], row.name);
      statements.push(
        db
          .prepare(
            `UPDATE codex_entries SET summary = ?, fields_json = ?, aliases_json = ?, updated_at = ? WHERE id = ? AND bible_id = ?`,
          )
          .bind(e.summary || row.summary, JSON.stringify(cleaned), JSON.stringify(aliases), now, row.id, bibleId),
      );
      touched.push(row.id);
    } else {
      const id = crypto.randomUUID();
      statements.push(
        db
          .prepare(
            `INSERT INTO codex_entries
              (id, bible_id, kind, name, aliases_json, summary, body_md, fields_json,
               image_r2_key, image_content_type, status, source_section_id, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, '', ?, NULL, NULL, 'canon', NULL, ?, ?, ?)`,
          )
          .bind(id, bibleId, kind, e.name, JSON.stringify(cleanAliases(e.aliases_add, e.name)), e.summary, JSON.stringify(cleaned), order++, now, now),
      );
      touched.push(id);
    }
  }
  return { statements, touched };
}
