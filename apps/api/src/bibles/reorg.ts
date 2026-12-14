// Réorganisation d'une bible pour la v2 (R5).
//
// Les bibles importées en v1 gardent leurs sections d'origine (« 2. THÈMES »,
// « 6. LES GARDIENS »…), que l'atelier v2 n'affiche nulle part. On les range
// dans une structure alignée sur l'atelier (une section par type de fiche),
// avec un bloc « ### Nom » par entité, pour que chaque fiche ait son dossier.
//
// Le texte n'est JAMAIS réécrit : la bible est lue comme un arbre de blocs
// (titres, et paragraphes-fiches « **Nom** — … »), l'IA ne voit que ce plan et
// dit où va chaque bloc ; ce module déplace les blocs mot pour mot, ajuste
// seulement les niveaux de titre, et vérifie qu'aucun mot n'a été perdu.
// Tout ici est pur ; l'appel à l'IA est dans reorg-ai.ts.

import type { SectionRow } from "./sections";

// ── Structure cible ──

export interface Target {
  key: string;
  title: string;
  axis: string | null;
  /** Section du socle v2 (gardée même vide) ; false pour une section libre. */
  base: boolean;
}

export const V2_TARGETS: readonly Target[] = [
  { key: "intro", title: "Introduction / pitch", axis: null, base: true },
  { key: "tone", title: "Ton, thèmes & style", axis: "tone", base: true },
  { key: "cosmology", title: "Cosmologie & règles du monde", axis: "cosmology", base: true },
  { key: "chronology", title: "Chronologie", axis: null, base: true },
  { key: "characters", title: "Personnages", axis: "characters", base: true },
  { key: "factions", title: "Factions & organisations", axis: null, base: true },
  { key: "geography", title: "Géographie & lieux", axis: "geography", base: true },
  { key: "items", title: "Objets & technologie", axis: null, base: true },
  { key: "plots", title: "Trames & conflits actifs", axis: "plots", base: true },
  { key: "notes", title: "Questions ouvertes & notes", axis: null, base: true },
];

/** Sections libres que le plan peut ajouter (peuples, magie…), au plus. */
export const MAX_EXTRA_SECTIONS = 3;

const ORIGIN_GUESS: Array<[RegExp, string]> = [
  [/intro|pitch/i, "intro"],
  [/\bton\b|style|th[eè]me|direction artistique|ambiance/i, "tone"],
  [/chrono|frise|[ée]poque/i, "chronology"],
  [/personnage|peuple/i, "characters"],
  [/faction|organisation|ordre|clan/i, "factions"],
  [/g[ée]ograph|lieu|ville|architecture/i, "geography"],
  [/objet|technolog|artefact/i, "items"],
  [/trame|intrigue|conflit|qu[eê]te|sc[ée]nario/i, "plots"],
  [/cosmolog|monde|r[eè]gle|magie/i, "cosmology"],
  [/question|note/i, "notes"],
];

/** Destination par défaut d'un bloc que le plan n'a pas rangé : d'après sa section d'origine. */
export function guessTarget(sectionTitle: string, axis: string | null): string {
  const byAxis = V2_TARGETS.find((t) => t.axis && t.axis === axis);
  if (byAxis) return byAxis.key;
  return ORIGIN_GUESS.find(([re]) => re.test(sectionTitle))?.[1] ?? "notes";
}

// ── Arbre de blocs ──

export interface Node {
  id: string;
  section_id: string;
  section_title: string;
  section_axis: string | null;
  /** text : début de section sans titre ; heading : un titre et son texte propre ; lead : paragraphe-fiche « **Nom** — … ». */
  kind: "text" | "heading" | "lead";
  /** Niveau du titre (1-6) ; 0 pour text et lead. */
  level: number;
  label: string;
  parent: string | null;
  /** Texte propre du bloc (sans ses enfants), tel quel. */
  md: string;
  order: number;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*```/;

interface Lead {
  title: string;
  body: string;
}

/**
 * Paragraphe-fiche : il s'ouvre sur un nom en gras suivi d'un tiret
 * (« **Auk** — Gardienne… », « **L'Impatient** *(nom à trouver)* — … ») ou
 * occupe seul sa première ligne (« **G4 — L'Impatient** » puis le texte).
 * Un gras qui finit par « : » est une étiquette (« **Statut :** »), pas un nom.
 */
export function parseLead(para: string): Lead | null {
  const lines = para.split("\n");
  const m = /^\*\*([^*\n]{1,80}?)\*\*(.*)$/.exec(lines[0].trim());
  if (!m) return null;
  const bold = m[1].trim();
  if (!bold || /[:：.!?]$/.test(bold)) return null;
  const rest = m[2];
  if (!rest.trim()) {
    if (lines.length < 2) return null;
    return { title: bold, body: lines.slice(1).join("\n").trim() };
  }
  const sep = /^((?:\s*\*[^*\n]+\*)?)\s*[—–-]\s+(.*)$/.exec(rest);
  if (!sep) return null;
  const title = `${bold}${sep[1] ? ` ${sep[1].trim()}` : ""}`;
  const body = [sep[2], ...lines.slice(1)].join("\n").trim();
  return body ? { title, body } : null;
}

/** Paragraphes d'un texte (séparés par des lignes vides), hors blocs de code. */
function paragraphs(lines: string[]): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let fenced = false;
  for (const l of lines) {
    if (FENCE.test(l)) fenced = !fenced;
    if (!fenced && !l.trim()) {
      if (cur.length) out.push(cur.join("\n"));
      cur = [];
    } else cur.push(l);
  }
  if (cur.length) out.push(cur.join("\n"));
  return out;
}

/** Découpe les sections en arbre de blocs, dans l'ordre de la bible. */
export function buildNodes(sections: SectionRow[]): Node[] {
  const nodes: Node[] = [];
  let n = 0;
  const push = (node: Omit<Node, "id" | "order">): Node => {
    const full = { ...node, id: `b${++n}`, order: n };
    nodes.push(full);
    return full;
  };

  for (const s of sections) {
    if (s.kind === "folder" || !s.content_md.trim()) continue;
    const base = { section_id: s.id, section_title: s.title, section_axis: s.axis };
    const lines = s.content_md.replace(/\r\n/g, "\n").split("\n");

    // Régions : le début sans titre, puis chaque titre jusqu'au titre suivant.
    const regions: Array<{ heading: { level: number; text: string; line: string } | null; body: string[] }> = [
      { heading: null, body: [] },
    ];
    let fenced = false;
    for (const l of lines) {
      if (FENCE.test(l)) fenced = !fenced;
      const h = !fenced && HEADING.exec(l);
      if (h) regions.push({ heading: { level: h[1].length, text: h[2].replace(/[*_`]/g, "").trim(), line: l }, body: [] });
      else regions[regions.length - 1].body.push(l);
    }

    const stack: Node[] = [];
    for (const r of regions) {
      let own: Node | null = null;
      if (r.heading) {
        while (stack.length && stack[stack.length - 1].level >= r.heading.level) stack.pop();
        own = push({
          ...base,
          kind: "heading",
          level: r.heading.level,
          label: r.heading.text,
          parent: stack[stack.length - 1]?.id ?? null,
          md: r.heading.line.trim(),
        });
        stack.push(own);
      }
      const paras = paragraphs(r.body);
      const leads = paras.map(parseLead);
      // Une liste de fiches compte au moins deux paragraphes-fiches.
      const isList = leads.filter(Boolean).length >= 2;
      const firstLead = isList ? leads.findIndex(Boolean) : -1;
      const intro = isList ? paras.slice(0, firstLead) : paras;
      if (intro.length) {
        if (own) own.md = [own.md, ...intro].join("\n\n");
        else
          own = push({ ...base, kind: "text", level: 0, label: s.title, parent: null, md: intro.join("\n\n") });
      }
      if (!isList) continue;
      let current: Node | null = null;
      paras.slice(firstLead).forEach((p, i) => {
        const lead = leads[firstLead + i];
        if (lead || !current) {
          current = push({
            ...base,
            kind: "lead",
            level: 0,
            label: (lead?.title ?? p.slice(0, 60)).replace(/[*_`]/g, "").trim(),
            parent: r.heading ? (own?.id ?? null) : null,
            md: p,
          });
        } else current.md += `\n\n${p}`;
      });
    }
  }
  return nodes;
}

// ── Plan et assemblage ──

export interface Move {
  /** Bloc à placer. */
  id: string;
  /** Clé de la section cible (V2_TARGETS ou section libre). */
  section: string;
  /** Regroupe des blocs sous un même titre créé (« Les Gardiens »). */
  under?: string | null;
}

export interface Plan {
  moves: Move[];
  extra_sections: Array<{ key: string; title: string }>;
}

export interface Built {
  sections: Array<{ key: string; title: string; axis: string | null; base: boolean; content_md: string }>;
  /** Mots perdus ou ajoutés hors des titres de regroupement : doit rester vide. */
  lost: string[];
  added: string[];
}

export function targetsOf(plan: Plan): Target[] {
  const extras = plan.extra_sections
    .filter((x) => x.key && x.title.trim() && !V2_TARGETS.some((t) => t.key === x.key))
    .slice(0, MAX_EXTRA_SECTIONS)
    .map((x) => ({ key: x.key, title: x.title.trim().slice(0, 120), axis: null, base: false }));
  // Les sections libres se rangent avant « Questions ouvertes & notes ».
  const notes = V2_TARGETS.length - 1;
  return [...V2_TARGETS.slice(0, notes), ...extras, V2_TARGETS[notes]];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Réécrit un titre markdown au niveau voulu (le texte du titre ne change pas). */
function relevel(md: string, level: number): string {
  const [first, ...rest] = md.split("\n");
  const h = /^(#{1,6})(\s+.*)$/.exec(first.trim());
  if (!h) return md;
  return [`${"#".repeat(Math.min(6, Math.max(1, level)))}${h[2]}`, ...rest].join("\n");
}

/** Assemble la bible selon un plan : les blocs déplacés mot pour mot. */
export function buildReorg(nodes: Node[], plan: Plan): Built {
  const targets = targetsOf(plan);
  const keys = new Set(targets.map((t) => t.key));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const moveOf = new Map(plan.moves.filter((m) => byId.has(m.id) && keys.has(m.section)).map((m) => [m.id, m]));

  const destCache = new Map<string, string>();
  const dest = (n: Node): string => {
    const hit = destCache.get(n.id);
    if (hit) return hit;
    const parent = n.parent ? byId.get(n.parent) : undefined;
    const d = moveOf.get(n.id)?.section ?? (parent ? dest(parent) : guessTarget(n.section_title, n.section_axis));
    destCache.set(n.id, d);
    return d;
  };
  // Racine : un bloc qui quitte son parent — ou un paragraphe-fiche rangé
  // explicitement, qui devient son propre bloc même à côté de son parent.
  const isRoot = (n: Node) => {
    const parent = n.parent ? byId.get(n.parent) : undefined;
    return !parent || dest(parent) !== dest(n) || (n.kind === "lead" && moveOf.has(n.id));
  };
  const children = new Map<string, Node[]>();
  for (const n of nodes) {
    if (n.parent && !isRoot(n)) children.set(n.parent, [...(children.get(n.parent) ?? []), n]);
  }

  /** Un bloc racine et ses descendants restés avec lui, au niveau visé. */
  const render = (root: Node, top: number): string[] => {
    const out: string[] = [];
    const offset = root.kind === "heading" ? top - root.level : 0;
    const walk = (n: Node) => {
      if (n === root && n.kind === "lead") {
        const lead = parseLead(n.md.split("\n\n")[0]);
        const tail = n.md.split("\n\n").slice(1);
        out.push(
          lead
            ? [`${"#".repeat(top)} ${lead.title}`, cap(lead.body), ...tail].join("\n\n")
            : `${"#".repeat(top)} ${n.label}\n\n${n.md}`,
        );
      } else if (n.kind === "heading") {
        out.push(n === root ? relevel(n.md, top) : relevel(n.md, n.level + offset));
      } else out.push(n.md);
      for (const c of children.get(n.id) ?? []) walk(c);
    };
    walk(root);
    return out;
  };

  const added: string[] = [];
  const sections = targets.map((t) => {
    const roots = nodes.filter((n) => isRoot(n) && dest(n) === t.key);
    const parts: string[] = [];
    const done = new Set<string>();
    for (const r of roots) {
      if (done.has(r.id)) continue;
      const under = moveOf.get(r.id)?.under?.trim();
      if (under) {
        const group = roots.filter((x) => moveOf.get(x.id)?.under?.trim() === under);
        parts.push(`### ${under}`);
        added.push(under);
        for (const g of group) {
          done.add(g.id);
          parts.push(...render(g, 4));
        }
      } else {
        done.add(r.id);
        parts.push(...render(r, 3));
      }
    }
    return { key: t.key, title: t.title, axis: t.axis, base: t.base, content_md: parts.join("\n\n") };
  });

  // Vérification : les mêmes mots, dans le même nombre (titres de regroupement en plus).
  const before = tally(nodes.map((n) => n.md).join("\n"));
  const after = tally(sections.map((s) => s.content_md).join("\n"));
  const allowed = tally(added.join("\n"));
  const lost: string[] = [];
  const extra: string[] = [];
  for (const [w, k] of before) if ((after.get(w) ?? 0) < k) lost.push(w);
  for (const [w, k] of after) if (k > (before.get(w) ?? 0) + (allowed.get(w) ?? 0)) extra.push(w);
  return { sections, lost, added: extra };
}

function tally(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean))
    m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

/** Empreinte du texte source : un plan ne s'applique qu'à la bible qu'il a lue. */
export function sourceKey(sections: SectionRow[]): string {
  return sections.map((s) => `${s.id}\u0000${s.title}\u0000${s.content_md}`).join("\u0001");
}

// ── Plan pour l'IA ──

/** Le plan de la bible tel que l'IA le lit : un bloc par ligne, indenté. */
export function outlineForAi(nodes: Node[]): string {
  const depth = new Map<string, number>();
  const lines: string[] = [];
  let section = "";
  for (const n of nodes) {
    if (n.section_id !== section) {
      section = n.section_id;
      lines.push(`\n== Section « ${n.section_title} » ==`);
    }
    const d = n.parent ? (depth.get(n.parent) ?? 0) + 1 : 0;
    depth.set(n.id, d);
    const body = n.md
      .replace(/^#{1,6}\s+.*$/m, "")
      .replace(/[#*_>`|]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const tag = n.kind === "heading" ? "titre" : n.kind === "lead" ? "fiche" : "texte";
    lines.push(`${"  ".repeat(d)}${n.id} [${tag}] ${n.label} (${n.md.length} car.) — ${body.slice(0, 110)}`);
  }
  return lines.join("\n").trim();
}
