// Routes /api/bibles/:id/codex — codex d'entités (refonte R1).
// Propriété vérifiée par findOwnedBible sur chaque appel. Le codex ne touche
// ni canon_md ni l'index RAG : il sera lu directement par le MJ v2 (R2).

import Anthropic from "@anthropic-ai/sdk";
import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { describeEntryImage } from "./describe";
import { requireAuth } from "../auth/middleware";
import { findOwnedBible } from "../bibles/db";
import { bareType, extFor, isSupportedType, MAX_IMAGE_BYTES } from "../bibles/moodboards";
import { listSections } from "../bibles/sections";
import {
  cleanAliases,
  cleanFields,
  isCodexKind,
  KINDS,
  MAX_BODY,
  MAX_NAME,
  MAX_SUMMARY,
  type CodexKind,
} from "./kinds";
import {
  deleteEntries,
  listEntries,
  listLinks,
  loadEntry,
  loadMap,
  toPublicEntry,
  toPublicMap,
  toPublicLink,
  type EntryRow,
} from "./db";
import { extractCodex, type ExtractedEntry } from "./extract";
import { MAX_MERGE, mergeRows } from "./merge";
import { buildEntityImagePrompt, entityImageSize } from "./entityart";
import { parsePalette, serializePalette } from "../bibles/palette";
import { generateOverview, MAX_OVERVIEWS_PER_DAY, readOverview } from "./overview";
import { appendPassage, defaultSection, findMentions, findPassages, newPassage, replacePassage } from "./dossier";
import { ensureSections } from "../bibles/classify";
import { regenerateCanon, type SectionRow } from "../bibles/sections";
import { reindexBible } from "../rag/store";
import {
  buildPaintPrompt,
  cleanArtStyle,
  MAX_ART_STYLE,
  PAINT_INPUT_MAX_BYTES,
  paintSize,
  runImageModel,
  takeImageQuota,
} from "./mappaint";
import {
  buildMapLayoutMessage,
  MAP_LAYOUT_MODEL,
  MAP_LAYOUT_PROMPT,
  MAP_LAYOUT_SCHEMA,
  MAX_LAYOUT_PLACES,
  MAX_LAYOUT_TOKENS,
  normalizeLayout,
} from "./maplayout";

export const codex = new Hono<AppEnv>();

codex.use("*", requireAuth);

const MAX_ENTRIES_PER_BIBLE = 2000;
const MAX_LINKS_PER_BIBLE = 6000;
const MAX_RELATION = 80;
/** Une carte se lit en détail : plus large que les portraits. */
const MAX_MAP_BYTES = 10 * 1024 * 1024;

async function owned(c: Context<AppEnv>) {
  return findOwnedBible(c.env.DB, c.req.param("id") ?? "", c.get("user").id);
}

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function cleanString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function countEntries(db: D1Database, bibleId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM codex_entries WHERE bible_id = ?`)
    .bind(bibleId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// GET /:id/codex — toutes les entrées et tous les liens, avec la définition
// des types (le front construit les fiches à partir de `kinds`).
codex.get("/:id/codex", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const [entries, links, map] = await Promise.all([
    listEntries(c.env.DB, bible.id),
    listLinks(c.env.DB, bible.id),
    loadMap(c.env.DB, bible.id),
  ]);
  return c.json({
    kinds: KINDS,
    entries: entries.map(toPublicEntry),
    links: links.map(toPublicLink),
    map: toPublicMap(map),
    art_style: bible.art_style ?? null,
    theme: parsePalette(bible.theme_json ?? null),
  });
});

// PUT /:id/codex/theme — { palette } : thème de l'univers (R5), en général une
// palette tirée d'un tableau de références analysé ; { palette: null } revient
// à la DA par défaut. Les nouvelles parties le prennent d'office.
// GET /:id/codex/overview — la vue d'ensemble : la synthèse rédigée (si elle
// existe) et si elle date, plus les parties jouées et les sessions d'écriture
// de l'univers. Le reste de la page vient de GET /:id/codex.
codex.get("/:id/codex/overview", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const overview = readOverview(bible.overview_json);
  const [latest, sessions, writing] = await Promise.all([
    c.env.DB.prepare(`SELECT MAX(updated_at) AS at FROM codex_entries WHERE bible_id = ?`)
      .bind(bible.id)
      .first<{ at: number | null }>(),
    c.env.DB.prepare(
      `SELECT gs.id, gs.status, gs.format, gs.created_at, gs.finished_at,
              substr(gs.summary_md, 1, 600) AS summary,
              (SELECT ch.name FROM session_members sm JOIN characters ch ON ch.id = sm.character_id
                WHERE sm.session_id = gs.id AND sm.character_id IS NOT NULL LIMIT 1) AS character_name
         FROM game_sessions gs
        WHERE gs.bible_id = ?
        ORDER BY gs.created_at DESC LIMIT 6`,
    )
      .bind(bible.id)
      .all(),
    c.env.DB.prepare(
      `SELECT s.id, s.title, s.updated_at,
              (SELECT COUNT(*) FROM writing_messages m WHERE m.writing_id = s.id) AS message_count
         FROM writing_sessions s WHERE s.bible_id = ? ORDER BY s.updated_at DESC LIMIT 4`,
    )
      .bind(bible.id)
      .all(),
  ]);
  const changedAt = Math.max(bible.updated_at, latest?.at ?? 0);
  const played = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM game_sessions WHERE bible_id = ?`)
    .bind(bible.id)
    .first<{ n: number }>();
  return c.json({
    overview,
    stale: !!overview && changedAt > overview.generated_at,
    sessions: sessions.results,
    sessions_count: played?.n ?? 0,
    writing: writing.results,
  });
});

// POST /:id/codex/overview/generate — (ré)écrit la synthèse : un appel IA,
// dix par jour et par auteur au plus.
codex.post("/:id/codex/overview/generate", async (c) => {
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: "not_configured" }, 503);
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const entries = await listEntries(c.env.DB, bible.id);
  if (!(bible.canon_md ?? "").trim() && !entries.length) return c.json({ error: "empty_universe" }, 409);

  const key = `overview:${c.get("user").id}:${new Date().toISOString().slice(0, 10)}`;
  const used = Number((await c.env.CACHE.get(key)) ?? 0);
  if (used >= MAX_OVERVIEWS_PER_DAY) return c.json({ error: "overview_quota" }, 429);

  let overview;
  try {
    overview = await generateOverview(c.env.ANTHROPIC_API_KEY, bible.title, bible.canon_md ?? "", entries);
  } catch (err) {
    console.error(`[overview] ${bible.id} :`, err);
    return c.json({ error: "overview_failed" }, 502);
  }
  await c.env.CACHE.put(key, String(used + 1), { expirationTtl: 2 * 24 * 3600 });
  // updated_at de la bible inchangé : la synthèse ne la « modifie » pas.
  await c.env.DB.prepare(`UPDATE bibles SET overview_json = ? WHERE id = ?`)
    .bind(JSON.stringify(overview), bible.id)
    .run();
  return c.json({ overview, stale: false });
});

codex.put("/:id/codex/theme", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (!body || body.palette === undefined) return c.json({ error: "invalid_palette" }, 400);
  const json = body.palette === null ? null : serializePalette(body.palette);
  if (body.palette !== null && json === null) return c.json({ error: "invalid_palette" }, 400);
  await c.env.DB.prepare(`UPDATE bibles SET theme_json = ? WHERE id = ?`).bind(json, bible.id).run();
  return c.json({ theme: parsePalette(json) });
});

// PUT /:id/codex/style — style visuel de l'univers (R5) : repris par toutes
// les images générées (portraits, décors, objets, peinture de la carte).
codex.put("/:id/codex/style", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (!body || (typeof body.art_style !== "string" && body.art_style !== null)) {
    return c.json({ error: "invalid_style" }, 400);
  }
  if (typeof body.art_style === "string" && body.art_style.length > MAX_ART_STYLE * 2) {
    return c.json({ error: "invalid_style" }, 400);
  }
  const style = cleanArtStyle(body.art_style) || null;
  await c.env.DB.prepare(`UPDATE bibles SET art_style = ? WHERE id = ?`).bind(style, bible.id).run();
  return c.json({ art_style: style });
});

/** Envoie une image générée au navigateur, sans l'enregistrer : l'auteur la
 *  regarde d'abord, et ne la garde que s'il le veut (PUT …/image ou …/map). */
function generatedImage(bytes: Uint8Array, type: string, left: number): Response {
  return new Response(bytes, {
    headers: { "content-type": type, "cache-control": "no-store", "x-images-left": String(left) },
  });
}

// ── Carte de l'univers (R5) : une image par bible, épingles sur les lieux ──
// Déclarées AVANT /:id/codex/:eid, qui sinon prendrait « map » pour un id.

codex.put("/:id/codex/map", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  let form: Record<string, unknown>;
  try {
    form = await c.req.parseBody();
  } catch {
    return c.json({ error: "missing_file" }, 400);
  }
  const file = form["file"];
  if (!(file instanceof File)) return c.json({ error: "missing_file" }, 400);
  const contentType = bareType(file.type || "");
  if (!isSupportedType(contentType)) return c.json({ error: "unsupported_type" }, 400);
  if (file.size > MAX_MAP_BYTES) return c.json({ error: "image_too_large" }, 413);

  const previous = await loadMap(c.env.DB, bible.id);
  const key = `codex/${bible.id}/map/${crypto.randomUUID()}.${extFor(contentType)}`;
  await c.env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType } });
  const row = { bible_id: bible.id, r2_key: key, content_type: contentType, updated_at: Date.now() };
  await c.env.DB.prepare(
    `INSERT INTO codex_maps (bible_id, r2_key, content_type, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(bible_id) DO UPDATE SET r2_key = excluded.r2_key,
       content_type = excluded.content_type, updated_at = excluded.updated_at`,
  )
    .bind(row.bible_id, row.r2_key, row.content_type, row.updated_at)
    .run();
  if (previous) purge(c, [previous.r2_key]);
  return c.json({ map: toPublicMap(row) });
});

codex.get("/:id/codex/map", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadMap(c.env.DB, bible.id);
  const object = row ? await c.env.BUCKET.get(row.r2_key) : null;
  if (!row || !object) return c.json({ error: "map_not_found" }, 404);
  return new Response(object.body, {
    headers: {
      "content-type": row.content_type,
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
});

// Retirer la carte garde les positions des lieux : une nouvelle image du même
// territoire les retrouve telles quelles.
codex.delete("/:id/codex/map", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadMap(c.env.DB, bible.id);
  if (row) {
    await c.env.DB.prepare(`DELETE FROM codex_maps WHERE bible_id = ?`).bind(bible.id).run();
    purge(c, [row.r2_key]);
  }
  return c.json({ map: null });
});

// POST /:id/codex/map/layout — générateur (R5) : un appel court place les lieux
// du codex et choisit la forme du monde. Rien n'est enregistré : l'auteur voit
// l'aperçu, et ne garde que s'il le veut (PUT …/map puis …/map/pins).
codex.post("/:id/codex/map/layout", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: "ai_unavailable" }, 503);
  const [entries, links] = await Promise.all([listEntries(c.env.DB, bible.id), listLinks(c.env.DB, bible.id)]);
  const locations = entries
    .filter((e) => e.kind === "location" && e.status === "canon")
    // Les plus décrits d'abord : ce sont eux qui portent la géographie.
    .sort((a, b) => b.summary.length + b.body_md.length - (a.summary.length + a.body_md.length))
    .slice(0, MAX_LAYOUT_PLACES);
  if (!locations.length) return c.json({ error: "no_locations" }, 400);

  try {
    const client = new Anthropic({ apiKey: c.env.ANTHROPIC_API_KEY });
    const response = await client.messages.create(
      {
        model: MAP_LAYOUT_MODEL,
        max_tokens: MAX_LAYOUT_TOKENS,
        system: MAP_LAYOUT_PROMPT,
        output_config: { effort: "low", format: { type: "json_schema", schema: MAP_LAYOUT_SCHEMA } },
        messages: [{ role: "user", content: buildMapLayoutMessage(bible.title, locations, links) }],
      },
      { maxRetries: 1 },
    );
    const text = response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
    const layout = normalizeLayout(JSON.parse(text), new Set(locations.map((l) => l.id)));
    return c.json({ layout });
  } catch (err) {
    console.error("[codex] disposition de carte échouée :", err);
    if (err instanceof Anthropic.APIError && (err.status === 401 || err.status === 403)) {
      return c.json({ error: "ai_key_invalid" }, 503);
    }
    return c.json({ error: "layout_failed" }, 502);
  }
});

// POST /:id/codex/map/paint — rendu peint (R5) : le dessin du générateur
// (miniature) est repeint par un modèle d'image qui garde la géographie.
// Rien n'est enregistré : l'image revient au navigateur, qui la montre à côté
// du dessin ; l'auteur garde l'une ou l'autre (PUT …/map).
codex.post("/:id/codex/map/paint", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  if (!c.env.AI) return c.json({ error: "ai_unavailable" }, 503);
  let form: Record<string, unknown>;
  try {
    form = await c.req.parseBody();
  } catch {
    return c.json({ error: "missing_file" }, 400);
  }
  const file = form["file"];
  if (!(file instanceof File)) return c.json({ error: "missing_file" }, 400);
  if (!isSupportedType(bareType(file.type || ""))) return c.json({ error: "unsupported_type" }, 400);
  if (file.size > PAINT_INPUT_MAX_BYTES) return c.json({ error: "image_too_large" }, 413);

  const quota = await takeImageQuota(c.env.CACHE, c.get("user").id);
  if (!quota) return c.json({ error: "image_quota" }, 429);

  const size = paintSize(Number(form["width"]), Number(form["height"]));
  try {
    const { bytes, type } = await runImageModel(c.env.AI, {
      prompt: buildPaintPrompt({ title: bible.title, artStyle: bible.art_style }),
      image: file,
      ...size,
    });
    await quota.commit();
    console.log(`[codex] carte peinte : ${size.width}×${size.height}, ${bytes.length} o`);
    return generatedImage(bytes, type, quota.left);
  } catch (err) {
    console.error("[codex] peinture de carte échouée :", err);
    return c.json({ error: "paint_failed" }, 502);
  }
});

// PUT /:id/codex/map/pins — pose (ou retire, pos null) plusieurs épingles d'un
// coup : la carte générée arrive avec tous ses lieux.
codex.put("/:id/codex/map/pins", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  const pins = Array.isArray(body?.pins) ? (body.pins as unknown[]) : null;
  if (!pins || pins.length > MAX_ENTRIES_PER_BIBLE) return c.json({ error: "invalid_pins" }, 400);
  const statements: D1PreparedStatement[] = [];
  for (const row of pins) {
    const p = (row ?? {}) as { id?: unknown; x?: unknown; y?: unknown };
    if (typeof p.id !== "string") return c.json({ error: "invalid_pins" }, 400);
    const off = p.x === null && p.y === null;
    const x = Number(p.x);
    const y = Number(p.y);
    if (!off && (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1)) {
      return c.json({ error: "invalid_pins" }, 400);
    }
    statements.push(
      c.env.DB.prepare(
        // updated_at reste : il versionne l'URL de l'image de l'entrée.
        `UPDATE codex_entries SET map_x = ?, map_y = ?
         WHERE id = ? AND bible_id = ? AND kind = 'location'`,
      ).bind(off ? null : Math.round(x * 10000) / 10000, off ? null : Math.round(y * 10000) / 10000, p.id, bible.id),
    );
  }
  if (statements.length) await c.env.DB.batch(statements);
  const entries = await listEntries(c.env.DB, bible.id);
  return c.json({ entries: entries.filter((e) => e.kind === "location").map(toPublicEntry) });
});

// POST /:id/codex — crée une entrée (canon d'emblée : c'est l'auteur qui écrit).
codex.post("/:id/codex", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (!body) return c.json({ error: "invalid_json" }, 400);

  if (!isCodexKind(body.kind)) return c.json({ error: "invalid_kind" }, 400);
  const name = cleanString(body.name, MAX_NAME);
  if (!name) return c.json({ error: "invalid_name" }, 400);
  if ((await countEntries(c.env.DB, bible.id)) >= MAX_ENTRIES_PER_BIBLE) {
    return c.json({ error: "too_many_entries" }, 409);
  }

  const kind: CodexKind = body.kind;
  const now = Date.now();
  const row: EntryRow = {
    id: crypto.randomUUID(),
    bible_id: bible.id,
    kind,
    name,
    aliases_json: JSON.stringify(cleanAliases(body.aliases, name)),
    summary: cleanString(body.summary, MAX_SUMMARY),
    body_md: cleanString(body.body_md, MAX_BODY),
    fields_json: JSON.stringify(cleanFields(kind, body.fields)),
    image_r2_key: null,
    image_content_type: null,
    status: "canon",
    source_section_id: null,
    sort_order: 0,
    created_at: now,
    updated_at: now,
  };
  await insertEntry(c.env.DB, row);
  return c.json({ entry: toPublicEntry(row) }, 201);
});

async function insertEntry(db: D1Database, row: EntryRow): Promise<void> {
  await insertStatement(db, row).run();
}

function insertStatement(db: D1Database, row: EntryRow): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO codex_entries
        (id, bible_id, kind, name, aliases_json, summary, body_md, fields_json,
         image_r2_key, image_content_type, status, source_section_id, sort_order,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.bible_id,
      row.kind,
      row.name,
      row.aliases_json,
      row.summary,
      row.body_md,
      row.fields_json,
      row.image_r2_key,
      row.image_content_type,
      row.status,
      row.source_section_id,
      row.sort_order,
      row.created_at,
      row.updated_at,
    );
}

// PATCH /:id/codex/:eid — modifie une entrée. Seules les clés présentes
// changent ; `fields` remplace l'ensemble des champs du type. Changer de type
// ne garde que les champs compatibles avec le nouveau.
codex.patch("/:id/codex/:eid", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid"));
  if (!row) return c.json({ error: "entry_not_found" }, 404);
  const body = await readJson(c);
  if (!body) return c.json({ error: "invalid_json" }, 400);

  const next = { ...row };
  if ("kind" in body) {
    if (!isCodexKind(body.kind)) return c.json({ error: "invalid_kind" }, 400);
    next.kind = body.kind;
  }
  if ("name" in body) {
    const name = cleanString(body.name, MAX_NAME);
    if (!name) return c.json({ error: "invalid_name" }, 400);
    next.name = name;
  }
  if ("aliases" in body) next.aliases_json = JSON.stringify(cleanAliases(body.aliases, next.name));
  if ("summary" in body) next.summary = cleanString(body.summary, MAX_SUMMARY);
  if ("body_md" in body) next.body_md = cleanString(body.body_md, MAX_BODY);
  if ("fields" in body || next.kind !== row.kind) {
    const source = "fields" in body ? body.fields : JSON.parse(row.fields_json);
    next.fields_json = JSON.stringify(cleanFields(next.kind, source));
  }
  if ("status" in body) {
    if (body.status !== "canon" && body.status !== "draft") {
      return c.json({ error: "invalid_status" }, 400);
    }
    next.status = body.status;
  }
  if ("map_pos" in body) {
    const pos = body.map_pos as { x?: unknown; y?: unknown } | null;
    if (pos === null) {
      next.map_x = null;
      next.map_y = null;
    } else {
      const x = Number(pos?.x);
      const y = Number(pos?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        return c.json({ error: "invalid_map_pos" }, 400);
      }
      next.map_x = Math.round(x * 10000) / 10000;
      next.map_y = Math.round(y * 10000) / 10000;
    }
  }
  next.updated_at = Date.now();

  await c.env.DB.prepare(
    `UPDATE codex_entries SET kind = ?, name = ?, aliases_json = ?, summary = ?,
       body_md = ?, fields_json = ?, status = ?, map_x = ?, map_y = ?, updated_at = ?
     WHERE id = ? AND bible_id = ?`,
  )
    .bind(
      next.kind,
      next.name,
      next.aliases_json,
      next.summary,
      next.body_md,
      next.fields_json,
      next.status,
      next.map_x ?? null,
      next.map_y ?? null,
      next.updated_at,
      row.id,
      bible.id,
    )
    .run();
  return c.json({ entry: toPublicEntry(next) });
});

// DELETE /:id/codex/:eid — l'entrée, ses liens et son image.
codex.delete("/:id/codex/:eid", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid"));
  if (!row) return c.json({ error: "entry_not_found" }, 404);
  const keys = await deleteEntries(c.env.DB, bible.id, [row.id]);
  purge(c, keys);
  return c.json({ ok: true });
});

function purge(c: Context<AppEnv>, keys: string[]): void {
  if (keys.length) {
    c.executionCtx.waitUntil(Promise.all(keys.map((k) => c.env.BUCKET.delete(k))).then(() => {}));
  }
}

// ── Images (une par entrée : portrait, décor, illustration de l'auteur) ──

/** Description de la nouvelle image pour le MJ, après la réponse. */
function describeLater(c: Context<AppEnv>, row: EntryRow & { image_r2_key: string }): void {
  c.executionCtx.waitUntil(
    describeEntryImage(c.env, row)
      .then(() => {})
      .catch((err) => console.error(`[codex] description d'image ratée ${row.id} :`, err)),
  );
}

codex.put("/:id/codex/:eid/image", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid"));
  if (!row) return c.json({ error: "entry_not_found" }, 404);

  let form: Record<string, unknown>;
  try {
    form = await c.req.parseBody();
  } catch {
    return c.json({ error: "missing_file" }, 400);
  }
  const file = form["file"];
  if (!(file instanceof File)) return c.json({ error: "missing_file" }, 400);
  const contentType = bareType(file.type || "");
  if (!isSupportedType(contentType)) return c.json({ error: "unsupported_type" }, 400);
  if (file.size > MAX_IMAGE_BYTES) return c.json({ error: "image_too_large" }, 413);

  // Clé neuve à chaque envoi : l'URL servie reste immuable et cachable.
  const key = `codex/${bible.id}/${row.id}/${crypto.randomUUID()}.${extFor(contentType)}`;
  await c.env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType } });
  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE codex_entries SET image_r2_key = ?, image_content_type = ?, updated_at = ?
     WHERE id = ? AND bible_id = ?`,
  )
    .bind(key, contentType, now, row.id, bible.id)
    .run();
  if (row.image_r2_key) purge(c, [row.image_r2_key]);
  describeLater(c, { ...row, image_r2_key: key, image_content_type: contentType });
  return c.json({
    entry: toPublicEntry({ ...row, image_r2_key: key, image_content_type: contentType, updated_at: now }),
  });
});

// POST /:id/codex/:eid/image/generate — image proposée pour une fiche
// (portrait, décor, objet…), d'après sa description et le style de l'univers.
codex.post("/:id/codex/:eid/image/generate", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  if (!c.env.AI) return c.json({ error: "ai_unavailable" }, 503);
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid"));
  if (!row) return c.json({ error: "entry_not_found" }, 404);
  const quota = await takeImageQuota(c.env.CACHE, c.get("user").id);
  if (!quota) return c.json({ error: "image_quota" }, 429);

  const entry = toPublicEntry(row);
  const size = entityImageSize(row.kind);
  try {
    const { bytes, type } = await runImageModel(c.env.AI, {
      prompt: buildEntityImagePrompt(
        { kind: row.kind, name: row.name, summary: row.summary, body_md: row.body_md, fields: entry.fields },
        { title: bible.title, artStyle: bible.art_style },
      ),
      ...size,
    });
    await quota.commit();
    console.log(`[codex] image générée (${row.kind}) : ${size.width}×${size.height}, ${bytes.length} o`);
    return generatedImage(bytes, type, quota.left);
  } catch (err) {
    console.error("[codex] génération d'image échouée :", err);
    return c.json({ error: "image_failed" }, 502);
  }
});

// POST /:id/codex/:eid/image/from-reference — { image_id } : une image d'un
// tableau de références devient l'image de la fiche (copie dans R2 : retirer
// l'image du tableau ne vide pas la fiche).
codex.post("/:id/codex/:eid/image/from-reference", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid"));
  if (!row) return c.json({ error: "entry_not_found" }, 404);
  const body = await readJson(c);
  const imageId = typeof body?.image_id === "string" ? body.image_id : "";
  const ref = await c.env.DB.prepare(
    `SELECT r2_key, content_type FROM moodboard_images WHERE id = ? AND bible_id = ?`,
  )
    .bind(imageId, bible.id)
    .first<{ r2_key: string; content_type: string }>();
  if (!ref) return c.json({ error: "image_not_found" }, 404);
  const object = await c.env.BUCKET.get(ref.r2_key);
  if (!object) return c.json({ error: "image_not_found" }, 404);

  const key = `codex/${bible.id}/${row.id}/${crypto.randomUUID()}.${extFor(ref.content_type)}`;
  await c.env.BUCKET.put(key, await object.arrayBuffer(), { httpMetadata: { contentType: ref.content_type } });
  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE codex_entries SET image_r2_key = ?, image_content_type = ?, updated_at = ?
     WHERE id = ? AND bible_id = ?`,
  )
    .bind(key, ref.content_type, now, row.id, bible.id)
    .run();
  if (row.image_r2_key) purge(c, [row.image_r2_key]);
  describeLater(c, { ...row, image_r2_key: key, image_content_type: ref.content_type });
  return c.json({
    entry: toPublicEntry({ ...row, image_r2_key: key, image_content_type: ref.content_type, updated_at: now }),
  });
});

// ── Dossier d'une fiche (R5) : ses passages dans la bible, éditables ──
// La bible reste la source du texte détaillé : ces routes la lisent et
// l'écrivent, puis régénèrent le canon que lit le MJ, comme l'éditeur.

const MAX_PASSAGE_CHARS = 200_000;

async function dossierContext(c: Context<AppEnv>) {
  const bible = await owned(c);
  if (!bible) return { error: c.json({ error: "not_found" }, 404) } as const;
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid") ?? "");
  if (!row) return { error: c.json({ error: "entry_not_found" }, 404) } as const;
  const { rows } = await ensureSections(c.env.DB, bible, { useAi: false });
  return { bible, row, sections: rows } as const;
}

function dossierBody(row: EntryRow, sections: SectionRow[]) {
  const who = { name: row.name, aliases: toPublicEntry(row).aliases };
  const passages = findPassages(who, sections);
  const mentions = findMentions(who, sections, passages);
  const target = defaultSection(row.kind, sections, row.source_section_id, mentions);
  return {
    passages,
    mentions,
    sections: sections.filter((s) => s.kind !== "folder").map((s) => ({ id: s.id, title: s.title })),
    default_section_id: target?.id ?? null,
  };
}

async function writeSection(c: Context<AppEnv>, bible: { id: string; title: string }, sectionId: string, md: string) {
  await c.env.DB.prepare(`UPDATE bible_sections SET content_md = ?, updated_at = ? WHERE id = ? AND bible_id = ?`)
    .bind(md, Date.now(), sectionId, bible.id)
    .run();
  const canon = await regenerateCanon(c.env.DB, bible.id, bible.title);
  c.executionCtx.waitUntil(reindexBible(c.env, bible.id, canon));
  return listSections(c.env.DB, bible.id);
}

// GET /:id/codex/:eid/dossier — les passages de la bible consacrés à la fiche.
codex.get("/:id/codex/:eid/dossier", async (c) => {
  const ctx = await dossierContext(c);
  if ("error" in ctx) return ctx.error;
  return c.json(dossierBody(ctx.row, ctx.sections));
});

// PUT /:id/codex/:eid/dossier — { section_id, original_md, content_md } :
// réécrit un passage en place. 409 si le passage a changé entre-temps.
codex.put("/:id/codex/:eid/dossier", async (c) => {
  const ctx = await dossierContext(c);
  if ("error" in ctx) return ctx.error;
  const body = await readJson(c);
  const sectionId = typeof body?.section_id === "string" ? body.section_id : "";
  const original = typeof body?.original_md === "string" ? body.original_md : "";
  const next = typeof body?.content_md === "string" ? body.content_md : null;
  if (!original || next === null || next.length > MAX_PASSAGE_CHARS) return c.json({ error: "invalid_passage" }, 400);
  const section = ctx.sections.find((s) => s.id === sectionId && s.kind !== "folder");
  if (!section) return c.json({ error: "section_not_found" }, 404);
  const md = replacePassage(section.content_md, original, next);
  if (md === null) return c.json({ error: "dossier_conflict" }, 409);
  const rows = await writeSection(c, ctx.bible, section.id, md);
  return c.json(dossierBody(ctx.row, rows));
});

// POST /:id/codex/:eid/dossier — { section_id, content_md } : écrit un premier
// passage (titré au nom de la fiche) à la fin de la section choisie.
codex.post("/:id/codex/:eid/dossier", async (c) => {
  const ctx = await dossierContext(c);
  if ("error" in ctx) return ctx.error;
  const body = await readJson(c);
  const text = typeof body?.content_md === "string" ? body.content_md.trim() : "";
  if (!text || text.length > MAX_PASSAGE_CHARS) return c.json({ error: "invalid_passage" }, 400);
  const section = ctx.sections.find((s) => s.id === body?.section_id && s.kind !== "folder");
  if (!section) return c.json({ error: "section_not_found" }, 404);
  const rows = await writeSection(c, ctx.bible, section.id, appendPassage(section.content_md, newPassage(ctx.row.name, text)));
  return c.json(dossierBody(ctx.row, rows), 201);
});

codex.get("/:id/codex/:eid/image", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid"));
  if (!row?.image_r2_key) return c.json({ error: "image_not_found" }, 404);
  const object = await c.env.BUCKET.get(row.image_r2_key);
  if (!object) return c.json({ error: "image_not_found" }, 404);
  return new Response(object.body, {
    headers: {
      "content-type": row.image_content_type ?? "application/octet-stream",
      // L'URL porte ?v=updated_at : une nouvelle image change l'URL.
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
});

codex.delete("/:id/codex/:eid/image", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const row = await loadEntry(c.env.DB, bible.id, c.req.param("eid"));
  if (!row) return c.json({ error: "entry_not_found" }, 404);
  if (row.image_r2_key) {
    const now = Date.now();
    await c.env.DB.prepare(
      `UPDATE codex_entries SET image_r2_key = NULL, image_content_type = NULL, updated_at = ?
       WHERE id = ? AND bible_id = ?`,
    )
      .bind(now, row.id, bible.id)
      .run();
    purge(c, [row.image_r2_key]);
    return c.json({
      entry: toPublicEntry({ ...row, image_r2_key: null, image_content_type: null, updated_at: now }),
    });
  }
  return c.json({ entry: toPublicEntry(row) });
});

// ── Liens ────────────────────────────────────────────────────────────────

codex.post("/:id/codex/links", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (!body) return c.json({ error: "invalid_json" }, 400);
  const fromId = cleanString(body.from_id, 64);
  const toId = cleanString(body.to_id, 64);
  if (!fromId || !toId || fromId === toId) return c.json({ error: "invalid_link" }, 400);

  const [from, to] = await Promise.all([
    loadEntry(c.env.DB, bible.id, fromId),
    loadEntry(c.env.DB, bible.id, toId),
  ]);
  if (!from || !to) return c.json({ error: "entry_not_found" }, 404);

  const relation = cleanString(body.relation, MAX_RELATION);
  const existing = await c.env.DB.prepare(
    `SELECT * FROM codex_links WHERE bible_id = ? AND from_id = ? AND to_id = ? AND relation = ?`,
  )
    .bind(bible.id, fromId, toId, relation)
    .first();
  if (existing) return c.json({ error: "link_exists" }, 409);
  const count = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM codex_links WHERE bible_id = ?`)
    .bind(bible.id)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_LINKS_PER_BIBLE) return c.json({ error: "too_many_links" }, 409);

  const link = {
    id: crypto.randomUUID(),
    bible_id: bible.id,
    from_id: fromId,
    to_id: toId,
    relation,
    created_at: Date.now(),
  };
  await c.env.DB.prepare(
    `INSERT INTO codex_links (id, bible_id, from_id, to_id, relation, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(link.id, link.bible_id, link.from_id, link.to_id, link.relation, link.created_at)
    .run();
  return c.json({ link: toPublicLink(link) }, 201);
});

codex.delete("/:id/codex/links/:lid", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const res = await c.env.DB.prepare(`DELETE FROM codex_links WHERE id = ? AND bible_id = ?`)
    .bind(c.req.param("lid"), bible.id)
    .run();
  if (!res.meta.changes) return c.json({ error: "link_not_found" }, 404);
  return c.json({ ok: true });
});

// ── Extraction assistée et validation en lot ──────────────────────────────

// POST /:id/codex/extract — un passage d'IA lit les sections de la bible et
// propose des entrées en brouillon (status draft) que l'auteur valide en lot.
// Les noms déjà présents au codex sont ignorés : relancer l'extraction après
// avoir écrit de nouvelles sections n'ajoute que les nouveautés.
codex.post("/:id/codex/extract", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: "ai_unavailable" }, 503);

  const sections = (await listSections(c.env.DB, bible.id)).filter(
    (s) => s.kind !== "folder" && s.content_md.trim() !== "",
  );
  const sources = sections.length
    ? sections.map((s) => ({ id: s.id, title: s.title, content_md: s.content_md }))
    : [{ id: null, title: bible.title, content_md: bible.canon_md ?? "" }];
  if (sources.every((s) => s.content_md.trim() === "")) {
    return c.json({ error: "empty_bible" }, 400);
  }

  const existing = await listEntries(c.env.DB, bible.id);
  let extracted: ExtractedEntry[];
  try {
    extracted = await extractCodex(c.env.ANTHROPIC_API_KEY, bible.title, sources);
  } catch (err) {
    console.error("[codex] extraction échouée :", err);
    // Clé refusée par Anthropic : réessayer ne sert à rien, il faut la changer.
    if (err instanceof Anthropic.APIError && (err.status === 401 || err.status === 403)) {
      return c.json({ error: "ai_key_invalid" }, 503);
    }
    return c.json({ error: "extraction_failed" }, 502);
  }

  const byName = new Map<string, string>();
  for (const row of existing) {
    byName.set(row.name.toLowerCase(), row.id);
    for (const alias of JSON.parse(row.aliases_json) as string[]) {
      byName.set(alias.toLowerCase(), row.id);
    }
  }
  const room = MAX_ENTRIES_PER_BIBLE - existing.length;
  const now = Date.now();
  const created: EntryRow[] = [];
  for (const e of extracted) {
    if (created.length >= room) break;
    if (byName.has(e.name.toLowerCase())) continue;
    const row: EntryRow = {
      id: crypto.randomUUID(),
      bible_id: bible.id,
      kind: e.kind,
      name: e.name,
      aliases_json: JSON.stringify(e.aliases),
      summary: e.summary,
      body_md: "",
      fields_json: JSON.stringify(e.fields),
      image_r2_key: null,
      image_content_type: null,
      status: "draft",
      source_section_id: e.source_id,
      sort_order: 0,
      created_at: now,
      updated_at: now,
    };
    created.push(row);
    byName.set(row.name.toLowerCase(), row.id);
    for (const alias of e.aliases) byName.set(alias.toLowerCase(), row.id);
  }

  // Liens proposés par l'IA, résolus par nom (sur les entrées nouvelles ou
  // existantes) ; seuls ceux qui partent d'une nouvelle entrée sont créés.
  const newIds = new Set(created.map((r) => r.id));
  const linkKeys = new Set<string>();
  const links: Array<{ id: string; from_id: string; to_id: string; relation: string }> = [];
  for (const e of extracted) {
    const fromId = byName.get(e.name.toLowerCase());
    if (!fromId || !newIds.has(fromId)) continue;
    for (const l of e.links) {
      const toId = byName.get(l.target.toLowerCase());
      if (!toId || toId === fromId) continue;
      const key = `${fromId}|${toId}|${l.relation}`;
      if (linkKeys.has(key)) continue;
      linkKeys.add(key);
      links.push({ id: crypto.randomUUID(), from_id: fromId, to_id: toId, relation: l.relation });
    }
  }

  const statements = [
    ...created.map((row) => insertStatement(c.env.DB, row)),
    ...links.map((l) =>
      c.env.DB.prepare(
        `INSERT INTO codex_links (id, bible_id, from_id, to_id, relation, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(l.id, bible.id, l.from_id, l.to_id, l.relation, now),
    ),
  ];
  for (let i = 0; i < statements.length; i += 100) {
    await c.env.DB.batch(statements.slice(i, i + 100));
  }

  return c.json({
    created: created.length,
    skipped: extracted.length - created.length,
    entries: created.map(toPublicEntry),
    links: links.map(toPublicLink),
  });
});

// POST /:id/codex/review — valide ou écarte des brouillons en lot.
// { accept?: string[] | "all", reject?: string[] | "all" } ; seuls les
// brouillons sont concernés, une entrée déjà au canon n'est jamais supprimée ici.
// POST /:id/codex/merge — { ids, into, name?, kind? } : fusionne des fiches
// en une seule (celle d'id `into`). Liens, références et image suivent ; les
// autres noms deviennent des alias. Rien n'est réécrit, rien ne se perd.
codex.post("/:id/codex/merge", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (!body) return c.json({ error: "invalid_json" }, 400);
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((v): v is string => typeof v === "string"))] : [];
  if (ids.length < 2 || ids.length > MAX_MERGE || typeof body.into !== "string" || !ids.includes(body.into)) {
    return c.json({ error: "invalid_merge" }, 400);
  }
  if ("kind" in body && body.kind !== undefined && !isCodexKind(body.kind)) {
    return c.json({ error: "invalid_kind" }, 400);
  }
  const name = typeof body.name === "string" ? cleanString(body.name, MAX_NAME) : "";
  const marks = ids.map(() => "?").join(",");
  const { results: rows } = await c.env.DB.prepare(
    `SELECT * FROM codex_entries WHERE bible_id = ? AND id IN (${marks})`,
  )
    .bind(bible.id, ...ids)
    .all<EntryRow>();
  if (rows.length !== ids.length) return c.json({ error: "entry_not_found" }, 404);

  const into = body.into;
  const merged = mergeRows(rows, into, { name: name || undefined, kind: body.kind as CodexKind | undefined });
  const others = ids.filter((id) => id !== into);
  const om = others.map(() => "?").join(",");
  const db = c.env.DB;
  await db.batch([
    db
      .prepare(
        `UPDATE codex_entries SET kind = ?, name = ?, aliases_json = ?, summary = ?, body_md = ?,
           fields_json = ?, image_r2_key = ?, image_content_type = ?, status = ?, map_x = ?, map_y = ?,
           source_section_id = ?, updated_at = ?
         WHERE id = ? AND bible_id = ?`,
      )
      .bind(
        merged.kind,
        merged.name,
        merged.aliases_json,
        merged.summary,
        merged.body_md,
        merged.fields_json,
        merged.image_r2_key,
        merged.image_content_type,
        merged.status,
        merged.map_x ?? null,
        merged.map_y ?? null,
        merged.source_section_id,
        merged.updated_at,
        into,
        bible.id,
      ),
    // Les liens des fiches absorbées passent à la fiche gardée…
    db.prepare(`UPDATE codex_links SET from_id = ? WHERE bible_id = ? AND from_id IN (${om})`).bind(into, bible.id, ...others),
    db.prepare(`UPDATE codex_links SET to_id = ? WHERE bible_id = ? AND to_id IN (${om})`).bind(into, bible.id, ...others),
    // … sans lien d'elle à elle-même ni doublon.
    db.prepare(`DELETE FROM codex_links WHERE bible_id = ? AND from_id = ? AND to_id = ?`).bind(bible.id, into, into),
    db
      .prepare(
        `DELETE FROM codex_links WHERE bible_id = ? AND (from_id = ? OR to_id = ?)
           AND id NOT IN (SELECT MIN(id) FROM codex_links WHERE bible_id = ? GROUP BY from_id, to_id, relation)`,
      )
      .bind(bible.id, into, into, bible.id),
    // Les images de référence qui illustraient une fiche absorbée illustrent la fiche gardée.
    db
      .prepare(
        `INSERT OR IGNORE INTO moodboard_image_entries (image_id, entry_id, bible_id, created_at)
         SELECT image_id, ?, bible_id, created_at FROM moodboard_image_entries
         WHERE bible_id = ? AND entry_id IN (${om})`,
      )
      .bind(into, bible.id, ...others),
    db.prepare(`DELETE FROM moodboard_image_entries WHERE bible_id = ? AND entry_id IN (${om})`).bind(bible.id, ...others),
    db.prepare(`DELETE FROM codex_entries WHERE bible_id = ? AND id IN (${om})`).bind(bible.id, ...others),
  ]);
  // Images des fiches absorbées qui ne servent plus.
  purge(
    c,
    rows.map((r) => r.image_r2_key).filter((k): k is string => !!k && k !== merged.image_r2_key),
  );
  return c.json({ entry: toPublicEntry(merged), removed: others });
});

codex.post("/:id/codex/review", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (!body) return c.json({ error: "invalid_json" }, 400);

  const drafts = (await listEntries(c.env.DB, bible.id)).filter((e) => e.status === "draft");
  const draftIds = new Set(drafts.map((d) => d.id));
  const pick = (value: unknown): string[] =>
    value === "all"
      ? [...draftIds]
      : Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string" && draftIds.has(v))
        : [];

  const reject = pick(body.reject);
  const rejectSet = new Set(reject);
  const accept = pick(body.accept).filter((id) => !rejectSet.has(id));

  const now = Date.now();
  for (let i = 0; i < accept.length; i += 50) {
    const chunk = accept.slice(i, i + 50);
    await c.env.DB.prepare(
      `UPDATE codex_entries SET status = 'canon', updated_at = ?
       WHERE bible_id = ? AND id IN (${chunk.map(() => "?").join(",")})`,
    )
      .bind(now, bible.id, ...chunk)
      .run();
  }
  purge(c, await deleteEntries(c.env.DB, bible.id, reject));
  return c.json({ accepted: accept.length, rejected: reject.length });
});
