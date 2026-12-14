// Routes /api/bibles/:id/edits — modifications ciblées de la bible (R5).
//   POST /:id/edits/integrate { text, proposal_id? } → plan (rien n'est écrit)
//   POST /:id/edits/analyze   { section_id }         → constats et corrections
//   POST /:id/writing/:wid/plan                       → ce qu'une session d'écriture a établi
//   POST /:id/edits/apply     { edits, entry_edits?, proposal_id? } → écrit, régénère le canon
// Chaque plan porte aussi la mise à jour des fiches du codex concernées.
// Le plan est vérifié avant d'être montré (chaque passage visé existe), puis
// revérifié à l'application sur le texte du moment : si l'auteur a changé la
// section entre-temps et qu'un passage n'y est plus, rien n'est écrit.

import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { requireAuth } from "../auth/middleware";
import { findOwnedBible } from "./db";
import { ensureSections } from "./classify";
import { listSections, regenerateCanon, toPublicSection, type SectionRow } from "./sections";
import { reindexBible } from "../rag/store";
import { applyEdits, cleanEdits, type Edit, type EditPreview } from "./edits";
import { parseTimeline } from "./timeline";
import { listEntries, toPublicEntry, type EntryRow } from "../codex/db";
import { checkEntryEdits, cleanEntryEdits, entryEditStatements, type CheckedEntryEdit } from "./entry-edits";
import {
  buildAnalyzePrompt,
  buildFixPrompt,
  buildTimelinePrompt,
  chronologySection,
  buildIntegratePrompt,
  buildWritingPrompt,
  MAX_EDIT_PLANS_PER_DAY,
  runEditPlan,
  type EditPlan,
} from "./edit-ai";

export const bibleEdits = new Hono<AppEnv>();
bibleEdits.use("*", requireAuth);

const MAX_INFO_CHARS = 20_000;

async function owned(c: Context<AppEnv>) {
  return findOwnedBible(c.env.DB, c.req.param("id") ?? "", c.get("user").id);
}

/** Quota partagé : plans d'intégration et analyses. */
async function takeQuota(c: Context<AppEnv>): Promise<boolean> {
  const key = `edits:${c.get("user").id}:${new Date().toISOString().slice(0, 10)}`;
  const used = Number((await c.env.CACHE.get(key)) ?? 0);
  if (used >= MAX_EDIT_PLANS_PER_DAY) return false;
  await c.env.CACHE.put(key, String(used + 1), { expirationTtl: 60 * 60 * 26 });
  return true;
}

export interface CheckedEdit extends Edit {
  section_title: string;
  preview: EditPreview;
}

/**
 * Vérifie un plan sur le texte actuel : chaque modification est essayée dans
 * l'ordre ; celles dont le passage est introuvable sont écartées (et comptées).
 */
export function checkPlan(sections: SectionRow[], plan: EditPlan, entries: EntryRow[] = []) {
  const titles = new Map(sections.map((s) => [s.id, s.title]));
  const all = plan.findings.flatMap((f, fi) => f.edits.map((e) => ({ fi, e })));
  let { results } = applyEdits(
    sections,
    all.map((x) => x.e),
  );
  // Un ajout dont le repère est introuvable (cité de travers) n'est pas
  // perdu : il va en fin de la section visée, où l'auteur le voit et le déplace.
  const lost = results.map((r, k) => (!r.ok && all[k].e.op === "insert_after" && sections.some((x) => x.id === all[k].e.section_id) ? k : -1)).filter((k) => k >= 0);
  if (lost.length) {
    for (const k of lost) {
      const e = all[k].e;
      all[k] = { ...all[k], e: { ...e, op: "append", find: "", reason: `${e.reason ? `${e.reason} ` : ""}(repère introuvable : placé en fin de section)` } };
    }
    results = applyEdits(
      sections,
      all.map((x) => x.e),
    ).results;
  }
  let dropped = 0;
  const findings = plan.findings.map((f) => ({
    ...f,
    edits: [] as CheckedEdit[],
    entry_updates: checkEntryEdits(entries, f.entry_updates ?? []) as CheckedEntryEdit[],
  }));
  all.forEach(({ fi, e }, k) => {
    const r = results[k];
    if (!r.ok) {
      dropped++;
      return;
    }
    findings[fi].edits.push({
      ...e,
      section_title: e.op === "new_section" ? (e.new_title ?? "") : (titles.get(e.section_id) ?? ""),
      preview: r.preview,
    });
  });
  return {
    summary: plan.summary,
    // Une intégration sans modification valable n'a rien à proposer ; un
    // constat d'analyse sans correction reste utile (à trancher par l'auteur).
    findings: findings.filter((f) => f.edits.length || f.entry_updates.length || (f.kind !== "integration" && f.kind !== "fiche")),
    dropped,
  };
}

async function plan(c: Context<AppEnv>, build: (sections: SectionRow[], entries: EntryRow[]) => string | null) {
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: "ai_unavailable" }, 503);
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  await ensureSections(c.env.DB, bible, { useAi: false });
  const sections = await listSections(c.env.DB, bible.id);
  const entries = await listEntries(c.env.DB, bible.id);
  const prompt = build(sections, entries);
  if (prompt === null) return c.json({ error: "section_not_found" }, 404);
  if (!(await takeQuota(c))) return c.json({ error: "edits_quota" }, 429);
  try {
    const raw = await runEditPlan(c.env.ANTHROPIC_API_KEY, prompt, sections);
    return c.json(checkPlan(sections, raw, entries));
  } catch (err) {
    console.error(`[edits] plan ${bible.id} :`, err);
    return c.json({ error: "edits_failed" }, 502);
  }
}

bibleEdits.post("/:id/edits/integrate", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { text?: unknown; origin?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_INFO_CHARS) return c.json({ error: "invalid_text" }, 400);
  const origin =
    typeof body?.origin === "string" && body.origin.trim()
      ? body.origin.trim().slice(0, 300)
      : "L'auteur l'a validée.";
  const bible = await owned(c);
  return plan(c, (sections, entries) => buildIntegratePrompt(bible?.title ?? "", sections, text, origin, entries));
});

bibleEdits.post("/:id/edits/analyze", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { section_id?: unknown } | null;
  const sid = typeof body?.section_id === "string" ? body.section_id : "";
  const bible = await owned(c);
  return plan(c, (sections, entries) => {
    const target = sections.find((s) => s.id === sid && s.kind !== "folder");
    if (!target) return null;
    return buildAnalyzePrompt(bible?.title ?? "", sections, target, entries);
  });
});

// POST /:id/edits/fix { section_id?, kind, title, explanation, instruction? }
// → plan qui corrige un constat resté sans modification.
bibleEdits.post("/:id/edits/fix", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const finding = { kind: str(body?.kind, 30) || "forme", title: str(body?.title, 200), explanation: str(body?.explanation, 2000) };
  if (!finding.title) return c.json({ error: "invalid_finding" }, 400);
  const instruction = str(body?.instruction, 2000);
  const sid = str(body?.section_id, 100);
  const bible = await owned(c);
  return plan(c, (sections, entries) => {
    const target = sid ? sections.find((s) => s.id === sid && s.kind !== "folder") : null;
    if (sid && !target) return null;
    return buildFixPrompt(bible?.title ?? "", sections, target ?? null, finding, instruction, entries);
  });
});

bibleEdits.post("/:id/writing/:wid/plan", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const session = await c.env.DB.prepare(`SELECT id FROM writing_sessions WHERE id = ? AND bible_id = ?`)
    .bind(c.req.param("wid"), bible.id)
    .first<{ id: string }>();
  if (!session) return c.json({ error: "not_found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT role, content FROM writing_messages WHERE writing_id = ? ORDER BY created_at, rowid`,
  )
    .bind(session.id)
    .all<{ role: string; content: string }>();
  if (!results.length) return c.json({ error: "empty_session" }, 400);
  const transcript = results
    .slice(-40)
    .map((m) => `${m.role === "user" ? "AUTEUR" : "PARTENAIRE"} : ${m.content}`)
    .join("\n\n");
  const body = (await c.req.json().catch(() => null)) as { instruction?: unknown } | null;
  const instruction = typeof body?.instruction === "string" ? body.instruction.trim().slice(0, 2000) : "";
  return plan(c, (sections, entries) => buildWritingPrompt(bible.title, sections, transcript, entries, instruction));
});

// GET /:id/timeline — la frise, lue dans la section chronologique.
bibleEdits.get("/:id/timeline", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  await ensureSections(c.env.DB, bible, { useAi: false });
  const chrono = chronologySection(await listSections(c.env.DB, bible.id));
  if (!chrono) return c.json({ section: null, timeline: null });
  return c.json({ section: toPublicSection(chrono), timeline: parseTimeline(chrono.content_md) });
});

// POST /:id/timeline/plan { mode: "format" | "gather" } → plan à relire.
bibleEdits.post("/:id/timeline/plan", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { mode?: unknown } | null;
  const mode = body?.mode === "gather" ? "gather" : body?.mode === "format" ? "format" : null;
  if (!mode) return c.json({ error: "invalid_mode" }, 400);
  const bible = await owned(c);
  return plan(c, (sections, entries) => {
    if (mode === "format" && !chronologySection(sections)) return null;
    return buildTimelinePrompt(bible?.title ?? "", sections, mode, entries);
  });
});

bibleEdits.post("/:id/edits/apply", async (c) => {
  const bible = await owned(c);
  if (!bible) return c.json({ error: "not_found" }, 404);
  const body = (await c.req.json().catch(() => null)) as { edits?: unknown; entry_edits?: unknown; proposal_id?: unknown } | null;
  const edits = cleanEdits(body?.edits ?? []);
  const entryEdits = cleanEntryEdits(body?.entry_edits);
  // Sans modification, seulement pour classer un élément déjà présent dans la bible.
  if (!edits || (!edits.length && !entryEdits.length && typeof body?.proposal_id !== "string")) {
    return c.json({ error: "invalid_edits" }, 400);
  }

  let proposalId: string | null = null;
  if (typeof body?.proposal_id === "string") {
    const p = await c.env.DB.prepare(`SELECT status FROM canon_proposals WHERE id = ? AND bible_id = ?`)
      .bind(body.proposal_id, bible.id)
      .first<{ status: string }>();
    if (!p) return c.json({ error: "not_found" }, 404);
    if (p.status !== "pending") return c.json({ error: "already_decided" }, 409);
    proposalId = body.proposal_id;
  }

  await ensureSections(c.env.DB, bible, { useAi: false });
  const sections = await listSections(c.env.DB, bible.id);
  const applied = applyEdits(sections, edits);
  const failed = applied.results.map((r, i) => (r.ok ? -1 : i)).filter((i) => i >= 0);
  // Tout ou rien : un passage disparu entre l'aperçu et l'application.
  if (failed.length) return c.json({ error: "edits_stale", failed }, 409);

  // Fiches : revérifiées sur leur état du moment (une fiche supprimée est ignorée).
  const entryRows = entryEdits.length ? await listEntries(c.env.DB, bible.id) : [];
  const checkedEntries = checkEntryEdits(entryRows, entryEdits);

  const now = Date.now();
  const cards = entryEditStatements(c.env.DB, bible.id, entryRows, checkedEntries, now);
  let order = sections.length ? Math.max(...sections.map((s) => s.sort_order)) + 1 : 0;
  const db = c.env.DB;
  const statements = [
    ...[...applied.updates].map(([id, content]) =>
      db.prepare(`UPDATE bible_sections SET content_md = ?, updated_at = ? WHERE id = ? AND bible_id = ?`).bind(content, now, id, bible.id),
    ),
    ...applied.creates.map((s) =>
      db
        .prepare(
          `INSERT INTO bible_sections (id, bible_id, title, content_md, is_base, axis, sort_order, updated_at, parent_id, kind)
           VALUES (?, ?, ?, ?, 0, NULL, ?, ?, NULL, 'section')`,
        )
        .bind(crypto.randomUUID(), bible.id, s.title, s.content_md, order++, now),
    ),
  ];
  statements.push(...cards.statements);
  if (proposalId) {
    statements.push(db.prepare(`UPDATE canon_proposals SET status = 'accepted' WHERE id = ?`).bind(proposalId));
  }
  if (!statements.length) return c.json({ ok: true, sections: [], entries: [] });
  await db.batch(statements);
  const touchedEntries = new Set(cards.touched);
  const entries = touchedEntries.size
    ? (await listEntries(db, bible.id)).filter((e) => touchedEntries.has(e.id)).map(toPublicEntry)
    : [];
  if (!applied.updates.size && !applied.creates.length) return c.json({ ok: true, sections: [], entries });
  const canon = await regenerateCanon(db, bible.id, bible.title);
  c.executionCtx.waitUntil(reindexBible(c.env, bible.id, canon));
  const fresh = await listSections(db, bible.id);
  const touched = new Set(applied.updates.keys());
  return c.json({
    ok: true,
    sections: fresh.filter((s) => touched.has(s.id) || applied.creates.some((n) => n.title === s.title)).map(toPublicSection),
    entries,
  });
});
