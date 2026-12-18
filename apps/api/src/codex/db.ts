// Accès D1 du codex : lignes brutes, vue publique, suppression en cascade.

import { cleanAliases, completeness, type CodexKind, type FieldValues } from "./kinds";

export interface EntryRow {
  id: string;
  bible_id: string;
  kind: CodexKind;
  name: string;
  aliases_json: string;
  summary: string;
  body_md: string;
  fields_json: string;
  image_r2_key: string | null;
  image_content_type: string | null;
  /** Description de l'image par le modèle, et la clé R2 qu'elle décrit. */
  image_description?: string | null;
  image_described_key?: string | null;
  /** Position sur la carte de l'univers, en fraction (0..1) ; lieux seulement. */
  map_x?: number | null;
  map_y?: number | null;
  status: "canon" | "draft";
  source_section_id: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface LinkRow {
  id: string;
  bible_id: string;
  from_id: string;
  to_id: string;
  relation: string;
  created_at: number;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Vue client : jamais la clé R2, seulement l'URL de service (avec version). */
export function toPublicEntry(row: EntryRow) {
  const fields = parseJson<FieldValues>(row.fields_json, {});
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    aliases: cleanAliases(parseJson<unknown>(row.aliases_json, []), row.name),
    summary: row.summary,
    body_md: row.body_md,
    fields,
    image_url: row.image_r2_key
      ? `/api/bibles/${row.bible_id}/codex/${row.id}/image?v=${row.updated_at}`
      : null,
    map_pos:
      typeof row.map_x === "number" && typeof row.map_y === "number"
        ? { x: row.map_x, y: row.map_y }
        : null,
    status: row.status,
    source_section_id: row.source_section_id,
    completeness: Math.round(completeness(row.kind, row.summary, fields) * 100) / 100,
    sort_order: row.sort_order,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function toPublicLink(row: Pick<LinkRow, "id" | "from_id" | "to_id" | "relation">) {
  return { id: row.id, from_id: row.from_id, to_id: row.to_id, relation: row.relation };
}

export async function listEntries(db: D1Database, bibleId: string): Promise<EntryRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM codex_entries WHERE bible_id = ?
       ORDER BY kind, sort_order, name COLLATE NOCASE`,
    )
    .bind(bibleId)
    .all<EntryRow>();
  return results;
}

export async function listLinks(db: D1Database, bibleId: string): Promise<LinkRow[]> {
  const { results } = await db
    .prepare(`SELECT * FROM codex_links WHERE bible_id = ? ORDER BY created_at`)
    .bind(bibleId)
    .all<LinkRow>();
  return results;
}

export async function loadEntry(
  db: D1Database,
  bibleId: string,
  entryId: string,
): Promise<EntryRow | null> {
  return db
    .prepare(`SELECT * FROM codex_entries WHERE id = ? AND bible_id = ?`)
    .bind(entryId, bibleId)
    .first<EntryRow>();
}

/** Supprime des entrées, leurs liens et leurs images. Renvoie les clés R2 à purger. */
export async function deleteEntries(
  db: D1Database,
  bibleId: string,
  ids: string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const keys: string[] = [];
  // Par paquets : D1 limite le nombre de paramètres liés par requête.
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const marks = chunk.map(() => "?").join(",");
    const { results } = await db
      .prepare(
        `SELECT image_r2_key FROM codex_entries
         WHERE bible_id = ? AND id IN (${marks}) AND image_r2_key IS NOT NULL`,
      )
      .bind(bibleId, ...chunk)
      .all<{ image_r2_key: string }>();
    keys.push(...results.map((r) => r.image_r2_key));
    await db.batch([
      db
        .prepare(`DELETE FROM moodboard_image_entries WHERE bible_id = ? AND entry_id IN (${marks})`)
        .bind(bibleId, ...chunk),
      db
        .prepare(
          `DELETE FROM codex_links WHERE bible_id = ?
           AND (from_id IN (${marks}) OR to_id IN (${marks}))`,
        )
        .bind(bibleId, ...chunk, ...chunk),
      db
        .prepare(`DELETE FROM codex_entries WHERE bible_id = ? AND id IN (${marks})`)
        .bind(bibleId, ...chunk),
    ]);
  }
  return keys;
}

/** Instructions de suppression de tout le codex d'une bible (cascade de DELETE /bibles/:id). */
export function codexPurgeStatements(db: D1Database, bibleId: string): D1PreparedStatement[] {
  return [
    db.prepare(`DELETE FROM moodboard_image_entries WHERE bible_id = ?`).bind(bibleId),
    db.prepare(`DELETE FROM codex_links WHERE bible_id = ?`).bind(bibleId),
    db.prepare(`DELETE FROM codex_entries WHERE bible_id = ?`).bind(bibleId),
    db.prepare(`DELETE FROM codex_maps WHERE bible_id = ?`).bind(bibleId),
  ];
}

// ── Carte de l'univers (R5) ──

export interface MapRow {
  bible_id: string;
  r2_key: string;
  content_type: string;
  updated_at: number;
}

export function loadMap(db: D1Database, bibleId: string): Promise<MapRow | null> {
  return db.prepare(`SELECT * FROM codex_maps WHERE bible_id = ?`).bind(bibleId).first<MapRow>();
}

export function toPublicMap(row: MapRow | null) {
  return row ? { image_url: `/api/bibles/${row.bible_id}/codex/map?v=${row.updated_at}` } : null;
}
