// Modifications ciblées d'une bible (R5) : remplacer tel passage, insérer
// après tel paragraphe, ajouter en fin de section, ouvrir une section. C'est
// le format commun de tout ce qui écrit dans la bible pour l'auteur (sessions
// d'écriture, éléments à trancher, analyse) : l'IA ne réécrit jamais une
// section entière, elle désigne le passage exact à changer, et ce module
// vérifie qu'il existe avant de toucher à quoi que ce soit. Pur, donc testable.

import type { SectionRow } from "./sections";

export type EditOp = "replace" | "insert_after" | "append" | "new_section";

export interface Edit {
  /** Section visée ; vide pour « new_section ». */
  section_id: string;
  op: EditOp;
  /** Passage existant, recopié mot pour mot (replace, insert_after). */
  find: string;
  /** Nouveau texte (markdown). Vide avec « replace » : le passage est supprimé. */
  text: string;
  /** Pourquoi cette modification, en une phrase, pour l'auteur. */
  reason: string;
  /** Titre de la section à créer (« new_section »). */
  new_title?: string;
}

export interface EditPreview {
  /** Un peu de texte autour, pour situer. */
  context_before: string;
  removed: string;
  added: string;
  context_after: string;
}

export type EditResult =
  | { ok: true; preview: EditPreview }
  | { ok: false; error: "not_found" | "ambiguous" | "unknown_section" | "empty" };

export const MAX_EDITS = 12;
export const MAX_EDIT_TEXT = 12_000;
const CONTEXT = 160;

/**
 * Où se trouve `find` dans `text` : à l'identique d'abord, puis en ignorant
 * les différences d'espaces et de retours à la ligne (le modèle recopie mal
 * les sauts de ligne). Null si absent ; « ambiguous » s'il apparaît deux fois.
 */
export function locate(text: string, find: string): { start: number; end: number } | null | "ambiguous" {
  const needle = find.trim();
  if (!needle) return null;
  const first = text.indexOf(needle);
  if (first >= 0) {
    if (text.indexOf(needle, first + 1) >= 0) return "ambiguous";
    return { start: first, end: first + needle.length };
  }
  // Repli : comparaison sur le texte aux espaces compactés, avec la table des positions d'origine.
  const map: number[] = [];
  let flat = "";
  let space = false;
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) {
      if (!space && flat) {
        flat += " ";
        map.push(i);
      }
      space = true;
    } else {
      flat += text[i];
      map.push(i);
      space = false;
    }
  }
  const n = needle.replace(/\s+/g, " ");
  const at = flat.indexOf(n);
  if (at < 0) return null;
  if (flat.indexOf(n, at + 1) >= 0) return "ambiguous";
  return { start: map[at], end: map[at + n.length - 1] + 1 };
}

/** Fin du bloc (paragraphe, liste…) qui contient la position. */
function blockEnd(text: string, pos: number): number {
  const next = text.indexOf("\n\n", pos);
  return next < 0 ? text.length : next;
}

const clip = (s: string, n: number, fromEnd: boolean) =>
  s.length <= n ? s : fromEnd ? `…${s.slice(s.length - n)}` : `${s.slice(0, n)}…`;

/**
 * Applique une modification à un texte de section. Renvoie le nouveau texte
 * et un aperçu, ou l'erreur qui l'empêche (rien n'est alors changé).
 */
export function applyEdit(text: string, edit: Edit): { text: string; result: EditResult } {
  const add = edit.text.trim();
  if (edit.op === "append") {
    if (!add) return { text, result: { ok: false, error: "empty" } };
    const base = text.replace(/\s+$/, "");
    const next = base ? `${base}\n\n${add}` : add;
    return {
      text: next,
      result: { ok: true, preview: { context_before: clip(base, CONTEXT, true), removed: "", added: add, context_after: "" } },
    };
  }
  const at = locate(text, edit.find);
  if (at === null) return { text, result: { ok: false, error: "not_found" } };
  if (at === "ambiguous") return { text, result: { ok: false, error: "ambiguous" } };

  if (edit.op === "insert_after") {
    if (!add) return { text, result: { ok: false, error: "empty" } };
    const end = blockEnd(text, at.end);
    const before = text.slice(0, end);
    const after = text.slice(end).replace(/^\n+/, "");
    const next = `${before}\n\n${add}${after ? `\n\n${after}` : ""}`;
    return {
      text: next,
      result: {
        ok: true,
        preview: {
          context_before: clip(before, CONTEXT, true),
          removed: "",
          added: add,
          context_after: clip(after, CONTEXT, false),
        },
      },
    };
  }

  // replace : un passage supprimé emporte les lignes vides qu'il laisse.
  let { start, end } = at;
  let before = text.slice(0, start);
  let after = text.slice(end);
  if (!add) {
    before = before.replace(/[ \t]*\n*$/, "");
    after = after.replace(/^[ \t]*\n*/, "");
    const glue = before && after ? "\n\n" : "";
    return {
      text: before + glue + after,
      result: {
        ok: true,
        preview: {
          context_before: clip(before, CONTEXT, true),
          removed: text.slice(start, end),
          added: "",
          context_after: clip(after, CONTEXT, false),
        },
      },
    };
  }
  return {
    text: before + add + after,
    result: {
      ok: true,
      preview: {
        context_before: clip(before, CONTEXT, true),
        removed: text.slice(start, end),
        added: add,
        context_after: clip(after, CONTEXT, false),
      },
    },
  };
}

export interface AppliedPlan {
  /** Nouveau texte des sections touchées. */
  updates: Map<string, string>;
  /** Sections à créer, dans l'ordre. */
  creates: Array<{ title: string; content_md: string }>;
  results: EditResult[];
}

/**
 * Applique une suite de modifications, dans l'ordre, sur les textes donnés :
 * une modification voit le texte laissé par les précédentes.
 */
export function applyEdits(sections: SectionRow[], edits: Edit[]): AppliedPlan {
  const byId = new Map(sections.filter((s) => s.kind !== "folder").map((s) => [s.id, s]));
  const updates = new Map<string, string>();
  const creates: Array<{ title: string; content_md: string }> = [];
  const results: EditResult[] = [];
  for (const edit of edits) {
    if (edit.op === "new_section") {
      const content = edit.text.trim();
      const title = (edit.new_title ?? "").trim();
      if (!content || !title) {
        results.push({ ok: false, error: "empty" });
        continue;
      }
      creates.push({ title, content_md: content });
      results.push({ ok: true, preview: { context_before: "", removed: "", added: content, context_after: "" } });
      continue;
    }
    const section = byId.get(edit.section_id);
    if (!section) {
      results.push({ ok: false, error: "unknown_section" });
      continue;
    }
    const current = updates.get(section.id) ?? section.content_md;
    const { text, result } = applyEdit(current, edit);
    if (result.ok) updates.set(section.id, text);
    results.push(result);
  }
  return { updates, creates, results };
}

/** Nettoie des modifications venues du modèle ou du client. */
export function cleanEdits(raw: unknown): Edit[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Edit[] = [];
  for (const item of raw.slice(0, MAX_EDITS * 2)) {
    const e = (item ?? {}) as Record<string, unknown>;
    const op = e.op;
    if (op !== "replace" && op !== "insert_after" && op !== "append" && op !== "new_section") continue;
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    const edit: Edit = {
      section_id: str(e.section_id, 100),
      op,
      find: str(e.find, MAX_EDIT_TEXT),
      text: str(e.text, MAX_EDIT_TEXT),
      reason: str(e.reason, 400).trim(),
    };
    if (op === "new_section") edit.new_title = str(e.new_title, 200).trim();
    if ((op === "replace" || op === "insert_after") && !edit.find.trim()) continue;
    out.push(edit);
    if (out.length >= MAX_EDITS) break;
  }
  return out;
}

// ── Liens internes écrits par l'IA ──
// Format : [texte](#bible:Section/Intertitre), parties encodées comme le fait
// l'éditeur. Le modèle écrit les titres en clair ; on les remet au format, on
// les rattache au titre exact, et un lien vers un endroit inconnu redevient
// du texte simple (jamais de lien cassé).

const foldTitle = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();

function headingsOf(md: string): string[] {
  const out: string[] = [];
  for (const line of md.split("\n")) {
    const m = /^(#{3,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push(m[2].trim());
  }
  return out;
}

export interface LinkTargets {
  sections: Map<string, { title: string; headings: Map<string, string> }>;
}

export function linkTargets(sections: Array<{ title: string; content_md: string; kind?: string }>, extraTitles: string[] = []): LinkTargets {
  const map: LinkTargets["sections"] = new Map();
  for (const s of sections) {
    if (s.kind === "folder") continue;
    map.set(foldTitle(s.title), { title: s.title, headings: new Map(headingsOf(s.content_md).map((h) => [foldTitle(h), h])) });
  }
  for (const t of extraTitles) if (t && !map.has(foldTitle(t))) map.set(foldTitle(t), { title: t, headings: new Map() });
  return { sections: map };
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Remet au format les liens #bible: d'un texte ; un lien sans cible connue devient du texte. */
export function normalizeLinks(text: string, targets: LinkTargets): string {
  return text.replace(/\[([^\]\n]+)\]\(#bible:([^)\n]*)\)/g, (_all, label: string, raw: string) => {
    const [s, ...rest] = decode(raw.trim()).split("/");
    const h = rest.join("/");
    const sec = targets.sections.get(foldTitle(s));
    if (!sec) return label;
    if (!h) return `[${label}](#bible:${encodeURIComponent(sec.title)})`;
    const head = sec.headings.get(foldTitle(h));
    // Intertitre inconnu : le lien vise la section entière plutôt que de casser.
    return head
      ? `[${label}](#bible:${encodeURIComponent(sec.title)}/${encodeURIComponent(head)})`
      : `[${label}](#bible:${encodeURIComponent(sec.title)})`;
  });
}
