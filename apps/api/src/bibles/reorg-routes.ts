// Routes /api/bibles/:id/reorg — réorganiser une bible pour la v2 (R5).
//
// POST plan    : l'IA lit le plan de la bible et dit où ranger chaque bloc
//                (quota par jour) ; renvoie les blocs, le plan et l'aperçu.
// POST preview : aperçu d'un plan retouché par l'auteur, sans IA.
// POST apply   : sauvegarde les sections, écrit la nouvelle organisation,
//                régénère le canon. Refusé si un mot se perdait.
// POST undo    : remet les sections sauvegardées.
// Un plan ne s'applique qu'à la bible qu'il a lue (empreinte « key »).

import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { requireAuth } from "../auth/middleware";
import { findOwnedBible } from "./db";
import { ensureSections } from "./classify";
import { listSections, regenerateCanon, type SectionRow } from "./sections";
import { reindexBible } from "../rag/store";
import { buildNodes, buildReorg, sourceKey, V2_TARGETS, type Node, type Plan } from "./reorg";
import { MAX_REORGS_PER_DAY, parsePlan, planReorg } from "./reorg-ai";

export const reorg = new Hono<AppEnv>();
reorg.use("*", requireAuth);

async function owned(c: Context<AppEnv>) {
  return findOwnedBible(c.env.DB, c.req.param("id") ?? "", c.get("user").id);
}

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function digest(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

/**
 * Une bible est « v2 » quand elle a le socle de sections de l'atelier, sans
 * dossiers imbriqués ; les sections libres ajoutées par la réorganisation
 * ou par l'auteur n'y changent rien.
 */
function needsReorg(sections: SectionRow[]): boolean {
  if (!sections.some((s) => s.content_md.trim())) return false;
  const titles = new Set(sections.map((s) => s.title));
  return sections.some((s) => s.kind === "folder") || V2_TARGETS.some((t) => !titles.has(t.title));
}

function publicNodes(nodes: Node[]) {
  return nodes.map((n) => ({
    id: n.id,
    kind: n.kind,
    label: n.label,
    parent: n.parent,
    section_title: n.section_title,
    chars: n.md.length,
    excerpt: n.md
      .replace(/^#{1,6}\s+.*$/m, "")
      .replace(/[#*_>`|]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160),
  }));
}

function preview(nodes: Node[], plan: Plan) {
  const built = buildReorg(nodes, plan);
  return {
    sections: built.sections.map((s) => ({
      key: s.key,
      title: s.title,
      base: s.base,
      chars: s.content_md.length,
      headings: s.content_md
        .split("\n")
        .map((l) => /^(#{3,4})\s+(.+)$/.exec(l))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => ({ level: m[1].length, text: m[2].replace(/[*_`]/g, "").trim() })),
    })),
    safe: built.lost.length === 0 && built.added.length === 0,
  };
}

/** Plan envoyé par le client, contrôlé contre les blocs de la bible. */
function clientPlan(body: Record<string, unknown> | null, nodes: Node[]): Plan | null {
  const plan = body?.plan as { moves?: unknown; extra_sections?: unknown } | undefined;
  return plan ? parsePlan(plan, nodes) : null;
}

async function load(c: Context<AppEnv>) {
  const bible = await owned(c);
  if (!bible) return null;
  const { rows } = await ensureSections(c.env.DB, bible, { useAi: false });
  const nodes = buildNodes(rows);
  return { bible, rows, nodes, key: await digest(sourceKey(rows)) };
}

// GET /:id/reorg — la bible a-t-elle besoin d'être réorganisée, et peut-on annuler ?
reorg.get("/:id/reorg", async (c) => {
  const ctx = await load(c);
  if (!ctx) return c.json({ error: "not_found" }, 404);
  const backup = await c.env.DB.prepare(`SELECT created_at FROM bible_section_backups WHERE bible_id = ?`)
    .bind(ctx.bible.id)
    .first<{ created_at: number }>();
  return c.json({ needed: needsReorg(ctx.rows), backup_at: backup?.created_at ?? null, blocks: ctx.nodes.length });
});

// POST /:id/reorg/plan — l'IA propose un rangement de chaque bloc.
reorg.post("/:id/reorg/plan", async (c) => {
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: "reorg_ai_not_configured" }, 503);
  const ctx = await load(c);
  if (!ctx) return c.json({ error: "not_found" }, 404);
  if (!ctx.nodes.length) return c.json({ error: "empty_bible" }, 409);

  const quotaKey = `reorg:${c.get("user").id}:${new Date().toISOString().slice(0, 10)}`;
  const used = Number((await c.env.CACHE.get(quotaKey)) ?? 0);
  if (used >= MAX_REORGS_PER_DAY) return c.json({ error: "reorg_quota" }, 429);
  await c.env.CACHE.put(quotaKey, String(used + 1), { expirationTtl: 60 * 60 * 26 });

  const { results: entries } = await c.env.DB.prepare(
    `SELECT kind, name FROM codex_entries WHERE bible_id = ? ORDER BY kind, name`,
  )
    .bind(ctx.bible.id)
    .all<{ kind: string; name: string }>();
  try {
    const plan = await planReorg(c.env.ANTHROPIC_API_KEY, ctx.bible.title, ctx.nodes, entries);
    return c.json({ key: ctx.key, nodes: publicNodes(ctx.nodes), plan, preview: preview(ctx.nodes, plan) });
  } catch (err) {
    console.error("reorg plan failed", err instanceof Error ? err.message : err);
    return c.json({ error: "reorg_failed" }, 502);
  }
});

// POST /:id/reorg/preview — { key, plan } : aperçu d'un plan retouché.
reorg.post("/:id/reorg/preview", async (c) => {
  const ctx = await load(c);
  if (!ctx) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (body?.key !== ctx.key) return c.json({ error: "reorg_stale" }, 409);
  const plan = clientPlan(body, ctx.nodes);
  if (!plan) return c.json({ error: "invalid_plan" }, 400);
  return c.json({ preview: preview(ctx.nodes, plan) });
});

// POST /:id/reorg/apply — { key, plan } : sauvegarde puis réorganise.
reorg.post("/:id/reorg/apply", async (c) => {
  const ctx = await load(c);
  if (!ctx) return c.json({ error: "not_found" }, 404);
  const body = await readJson(c);
  if (body?.key !== ctx.key) return c.json({ error: "reorg_stale" }, 409);
  const plan = clientPlan(body, ctx.nodes);
  if (!plan) return c.json({ error: "invalid_plan" }, 400);
  const built = buildReorg(ctx.nodes, plan);
  if (built.lost.length || built.added.length) {
    console.error("reorg unsafe", { lost: built.lost.slice(0, 10), added: built.added.slice(0, 10) });
    return c.json({ error: "reorg_unsafe" }, 422);
  }

  const now = Date.now();
  const insert = c.env.DB.prepare(
    `INSERT INTO bible_sections (id, bible_id, title, content_md, is_base, axis, sort_order, updated_at, parent_id, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'section')`,
  );
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO bible_section_backups (bible_id, sections_json, created_at) VALUES (?, ?, ?)
       ON CONFLICT(bible_id) DO UPDATE SET sections_json = excluded.sections_json, created_at = excluded.created_at`,
    ).bind(ctx.bible.id, JSON.stringify(ctx.rows), now),
    c.env.DB.prepare(`DELETE FROM bible_sections WHERE bible_id = ?`).bind(ctx.bible.id),
    ...built.sections.map((s, i) =>
      insert.bind(crypto.randomUUID(), ctx.bible.id, s.title, s.content_md, s.base ? 1 : 0, s.axis, i, now),
    ),
    // Les anciennes sections disparaissent : la provenance des fiches aussi.
    c.env.DB.prepare(`UPDATE codex_entries SET source_section_id = NULL WHERE bible_id = ?`).bind(ctx.bible.id),
  ]);
  const canon = await regenerateCanon(c.env.DB, ctx.bible.id, ctx.bible.title);
  c.executionCtx.waitUntil(reindexBible(c.env, ctx.bible.id, canon));
  const rows = await listSections(c.env.DB, ctx.bible.id);
  return c.json({ ok: true, sections: rows.map((r) => ({ id: r.id, title: r.title })), backup_at: now });
});

// POST /:id/reorg/undo — remet les sections d'avant la dernière réorganisation.
reorg.post("/:id/reorg/undo", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const backup = await c.env.DB.prepare(`SELECT sections_json FROM bible_section_backups WHERE bible_id = ?`)
    .bind(bible.id)
    .first<{ sections_json: string }>();
  if (!backup) return c.json({ error: "no_backup" }, 404);
  const rows = JSON.parse(backup.sections_json) as SectionRow[];
  // Les dossiers parents avant leurs enfants (clé étrangère parent_id).
  const depth = (r: SectionRow): number => {
    const p = rows.find((x) => x.id === r.parent_id);
    return p ? 1 + depth(p) : 0;
  };
  const ordered = [...rows].sort((a, b) => depth(a) - depth(b));
  const insert = c.env.DB.prepare(
    `INSERT INTO bible_sections (id, bible_id, title, content_md, is_base, axis, sort_order, updated_at, parent_id, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM bible_sections WHERE bible_id = ?`).bind(bible.id),
    ...ordered.map((r) =>
      insert.bind(r.id, bible.id, r.title, r.content_md, r.is_base, r.axis, r.sort_order, Date.now(), r.parent_id, r.kind),
    ),
    c.env.DB.prepare(`DELETE FROM bible_section_backups WHERE bible_id = ?`).bind(bible.id),
  ]);
  const canon = await regenerateCanon(c.env.DB, bible.id, bible.title);
  c.executionCtx.waitUntil(reindexBible(c.env, bible.id, canon));
  return c.json({ ok: true });
});
