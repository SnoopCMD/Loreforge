// Dossier d'une fiche (R5) : le texte long de la bible qui parle de l'entité.
//
// La bible reste la seule source du texte détaillé — c'est elle que le MJ lit,
// et c'est là qu'écrivent les sessions d'écriture et la boîte canon. Le
// dossier en est une VUE : les passages dont l'intitulé nomme l'entité (un
// titre markdown et tout ce qu'il couvre, ou une section entière), éditables
// en place. Tout ici est pur et sans IA.

import type { SectionRow } from "../bibles/sections";

export interface Passage {
  section_id: string;
  section_title: string;
  /** Titre du passage (ligne markdown sans les #), null = la section entière. */
  heading: string | null;
  /** Niveau du titre (1-6), 0 pour une section entière. */
  level: number;
  /** Texte exact du passage, titre compris : la clé de l'édition. */
  content_md: string;
  /** Intitulé = nom (ou alias) de l'entité ; sinon il le contient seulement. */
  exact: boolean;
}

const MAX_PASSAGES = 8;

/** Minuscules, sans accents, balisage ni ponctuation, bordé d'espaces. */
function fold(s: string): string {
  return ` ${s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

const ARTICLE = /^ (le|la|les|l|un|une|des|du|de|d) /;

/**
 * Cœur d'un intitulé : sans numérotation (« 6. », « 5.1 », « G4 — »,
 * « § »), sans parenthèses ni article de tête. « 6. LES GARDIENS » → gardiens.
 */
function core(title: string): string {
  const bare = title
    .replace(/[*_`~]/g, "")
    .replace(/^\s*(§\s*)?([A-Z]?\d+(\.\d+)*\.?|[A-Z]\d+(\s*[–-]\s*[A-Z]?\d+)?)\s*[—–:.-]?\s+/u, "")
    .replace(/\([^)]*\)/g, " ");
  return fold(bare).replace(ARTICLE, " ");
}

function needles(name: string, aliases: string[]): string[] {
  const out = new Set<string>();
  for (const raw of [name, ...aliases]) {
    const f = fold(raw.replace(/[*_`~]/g, ""));
    const bare = f.replace(ARTICLE, " ");
    if (bare.trim().length >= 3) out.add(bare);
    if (f.trim().length >= 3) out.add(f);
  }
  return [...out];
}

/** exact : l'intitulé EST le nom ; partial : il le contient ; null : rien. */
function matchTitle(title: string, keys: string[]): "exact" | "partial" | null {
  const c = core(title);
  if (keys.some((k) => k === c)) return "exact";
  const whole = fold(title.replace(/[*_`~]/g, ""));
  return keys.some((k) => whole.includes(k) || c.includes(k)) ? "partial" : null;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

interface Heading {
  line: number;
  level: number;
  text: string;
}

/** Titres markdown d'un texte, hors blocs de code. */
export function headingsOf(md: string): Heading[] {
  const out: Heading[] = [];
  let fenced = false;
  md.split("\n").forEach((l, i) => {
    if (/^\s*```/.test(l)) fenced = !fenced;
    if (fenced) return;
    const m = HEADING.exec(l);
    if (m) out.push({ line: i, level: m[1].length, text: m[2] });
  });
  return out;
}

/** Fin (exclue) du bloc ouvert par un titre : le prochain titre de même niveau ou plus haut. */
function blockEnd(heads: Heading[], idx: number, total: number): number {
  const h = heads[idx];
  for (let j = idx + 1; j < heads.length; j++) if (heads[j].level <= h.level) return heads[j].line;
  return total;
}

/** Passages de la bible consacrés à une entité, les plus exacts d'abord. */
export function findPassages(
  entry: { name: string; aliases: string[] },
  sections: SectionRow[],
): Passage[] {
  const keys = needles(entry.name, entry.aliases);
  if (!keys.length) return [];
  const found: Array<Passage & { order: number; start: number; end: number }> = [];

  sections.forEach((s, order) => {
    if (s.kind === "folder" || !s.content_md.trim()) return;
    const lines = s.content_md.split("\n");
    const whole = matchTitle(s.title, keys);
    if (whole) {
      found.push({
        section_id: s.id,
        section_title: s.title,
        heading: null,
        level: 0,
        content_md: s.content_md,
        exact: whole === "exact",
        order,
        start: 0,
        end: lines.length,
      });
    }
    const heads = headingsOf(s.content_md);
    heads.forEach((h, i) => {
      const m = matchTitle(h.text, keys);
      if (!m) return;
      const end = blockEnd(heads, i, lines.length);
      found.push({
        section_id: s.id,
        section_title: s.title,
        heading: h.text.replace(/[*_`]/g, "").trim(),
        level: h.level,
        content_md: lines.slice(h.line, end).join("\n").trimEnd(),
        exact: m === "exact",
        order,
        start: h.line,
        end,
      });
    });
  });

  // Un passage déjà contenu dans un autre de la même section est redondant :
  // la section « Les Gardiens » montre déjà son « ### Fiches des Gardiens ».
  const kept = found.filter(
    (p) =>
      !found.some(
        (q) =>
          q !== p &&
          q.section_id === p.section_id &&
          q.start <= p.start &&
          q.end >= p.end &&
          (q.end - q.start > p.end - p.start || q.level < p.level),
      ),
  );
  return kept
    // Exacts d'abord ; à exactitude égale, le plus large (une section entière
    // avant un sous-titre homonyme), puis l'ordre de la bible.
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.level - b.level || a.order - b.order || a.start - b.start)
    .slice(0, MAX_PASSAGES)
    .map(({ order: _o, start: _s, end: _e, ...p }) => p);
}

export interface Mention {
  section_id: string;
  section_title: string;
  /** Titre sous lequel le paragraphe se trouve, s'il y en a un. */
  heading: string | null;
  excerpt: string;
}

const MAX_MENTIONS = 6;
const MAX_EXCERPT = 420;

/**
 * Paragraphes de la bible qui nomment l'entité, hors de ses passages : ce que
 * le reste de l'univers dit d'elle (« Primordiaux » dans le fonctionnement
 * des Gardiens). Lecture seule.
 */
export function findMentions(
  entry: { name: string; aliases: string[] },
  sections: SectionRow[],
  passages: Passage[],
): Mention[] {
  const keys = needles(entry.name, entry.aliases);
  if (!keys.length) return [];
  const out: Mention[] = [];
  for (const s of sections) {
    if (s.kind === "folder" || !s.content_md.trim()) continue;
    const inside = passages.filter((p) => p.section_id === s.id).map((p) => p.content_md);
    if (inside.some((p) => p === s.content_md)) continue;
    let heading: string | null = null;
    for (const block of s.content_md.split(/\n{2,}/)) {
      const h = HEADING.exec(block.trim());
      if (h && !block.trim().includes("\n")) {
        heading = h[2].replace(/[*_`]/g, "").trim();
        continue;
      }
      if (inside.some((p) => p.includes(block))) continue;
      const text = block.replace(/^#{1,6}\s+.*$/gm, "").trim();
      if (!text || !keys.some((k) => fold(text).includes(k))) continue;
      out.push({ section_id: s.id, section_title: s.title, heading, excerpt: excerptOf(text, keys) });
      if (out.length >= MAX_MENTIONS) return out;
    }
  }
  return out;
}

const ITEM = /^\s*([-*+]|\d+[.)])\s/;
const ROW = /^\s*\|/;

/**
 * Extrait lisible d'un bloc qui nomme l'entité, en markdown : d'une liste,
 * les seuls items qui la nomment ; d'un tableau, l'en-tête et les lignes qui
 * la nomment ; d'un paragraphe, son début.
 */
function excerptOf(text: string, keys: string[]): string {
  const lines = text.split("\n").filter((l) => l.trim());
  const names = (l: string) => keys.some((k) => fold(l).includes(k));
  if (lines.every((l) => ROW.test(l))) {
    const [head, sep, ...rows] = lines;
    return [head, sep, ...rows.filter(names)].join("\n");
  }
  if (lines.some((l) => ITEM.test(l))) {
    const kept = lines.filter((l) => ITEM.test(l) && names(l));
    if (kept.length) return kept.slice(0, 4).join("\n");
  }
  const plain = text.replace(/^>\s?/gm, "").replace(/\s+/g, " ");
  return plain.length > MAX_EXCERPT ? `${plain.slice(0, MAX_EXCERPT).replace(/\s\S*$/, "")}…` : plain;
}

/**
 * Remplace un passage dans le texte de sa section. null si le passage n'y est
 * plus tel quel (modifié entre-temps) ou s'y trouve deux fois : on ne devine
 * pas, l'auteur recharge.
 */
export function replacePassage(sectionMd: string, original: string, next: string): string | null {
  if (sectionMd === original) return next;
  const at = sectionMd.indexOf(original);
  if (at < 0 || sectionMd.indexOf(original, at + 1) >= 0) return null;
  return sectionMd.slice(0, at) + next.trimEnd() + sectionMd.slice(at + original.length);
}

const KIND_AXIS: Record<string, string> = {
  character: "characters",
  location: "geography",
  quest: "plots",
  concept: "cosmology",
  rule: "cosmology",
};
const KIND_TITLE: Record<string, RegExp> = {
  faction: /faction|organisation/i,
  item: /objet|technolog|artefact/i,
  quest: /trame|intrigue|conflit|qu[eê]te|sc[ée]nario/i,
};

/**
 * Section où écrire le dossier d'une entité qui n'en a pas encore : celle qui
 * en parle le plus (Auk, gardienne, vit dans « Les Gardiens » même si la
 * fiche a été extraite d'ailleurs), sinon celle d'où la fiche vient, sinon
 * celle de son type.
 */
export function defaultSection(
  kind: string,
  sections: SectionRow[],
  sourceSectionId: string | null,
  mentions: Array<{ section_id: string }> = [],
): SectionRow | null {
  const usable = sections.filter((s) => s.kind !== "folder");
  const count = new Map<string, number>();
  for (const m of mentions) count.set(m.section_id, (count.get(m.section_id) ?? 0) + 1);
  const most = [...usable]
    .filter((s) => count.has(s.id))
    .sort((x, y) => (count.get(y.id) ?? 0) - (count.get(x.id) ?? 0))[0];
  return (
    most ??
    usable.find((s) => s.id === sourceSectionId) ??
    (KIND_TITLE[kind] ? usable.find((s) => KIND_TITLE[kind].test(s.title)) : undefined) ??
    usable.find((s) => s.axis === KIND_AXIS[kind]) ??
    usable.find((s) => s.axis === "cosmology") ??
    usable[0] ??
    null
  );
}

/**
 * Nouveau passage : un titre au nom de l'entité, puis le texte — sauf si le
 * texte s'ouvre déjà sur un titre qui la nomme.
 */
export function newPassage(name: string, body: string): string {
  const text = body.trim();
  const first = HEADING.exec(text.split("\n")[0]);
  if (first && matchTitle(first[2], needles(name, []))) return text;
  return `### ${name}\n\n${text}`;
}

export function appendPassage(sectionMd: string, block: string): string {
  const base = sectionMd.trimEnd();
  return base ? `${base}\n\n${block}` : block;
}
