// Vue d'ensemble de l'univers (R5) : la page d'accueil du projet dans
// l'atelier. L'IA en rédige une fois la partie « lecture » — accroche,
// présentation, parties choisies pour CET univers, pistes ouvertes — à partir
// de la bible et du codex ; le reste de la page (figures, lieux, parties
// jouées…) est calculé sans IA côté client.

import Anthropic from "@anthropic-ai/sdk";
import type { EntryRow } from "./db";

export const OVERVIEW_MODEL = "claude-sonnet-5-5";
/** Repli si Sonnet 5.5 décline (seul modèle accepté en liste pour lui). */
const OVERVIEW_FALLBACK = "claude-sonnet-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Le canon entier tient (≈ 35k tokens au plus) : c'est la source de vérité. */
const MAX_CANON_CHARS = 120_000;
const MAX_INDEX_ENTRIES = 300;
export const MAX_OVERVIEWS_PER_DAY = 10;

/** Icônes que le front sait dessiner, au choix du modèle par partie. */
export const PART_ICONS = ["map", "users", "flag", "gem", "quest", "feather", "sparkle", "rule", "bulb", "palette"] as const;
export type PartIcon = (typeof PART_ICONS)[number];

export interface OverviewPart {
  title: string;
  icon: PartIcon;
  body_md: string;
  /** Noms de fiches du codex que la partie met en avant. */
  entries: string[];
}
export interface Overview {
  tagline: string;
  pitch: string;
  parts: OverviewPart[];
  threads: string[];
  generated_at: number;
}

export const OVERVIEW_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["tagline", "pitch", "parts", "threads"],
  properties: {
    tagline: { type: "string" },
    pitch: { type: "string" },
    parts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "icon", "body_md", "entries"],
        properties: {
          title: { type: "string" },
          icon: { type: "string", enum: [...PART_ICONS] },
          body_md: { type: "string" },
          entries: { type: "array", items: { type: "string" } },
        },
      },
    },
    threads: { type: "array", items: { type: "string" } },
  },
} as const;

const KIND_LABEL: Record<string, string> = {
  location: "Lieux",
  character: "Personnages",
  faction: "Factions",
  item: "Objets",
  quest: "Trames",
  concept: "Concepts",
  rule: "Règles",
};

export function buildOverviewPrompt(title: string, canonMd: string, entries: EntryRow[]): string {
  const canon =
    canonMd.length > MAX_CANON_CHARS ? `${canonMd.slice(0, MAX_CANON_CHARS)}\n\n[… suite de la bible coupée]` : canonMd;
  const byKind = new Map<string, string[]>();
  for (const e of entries.filter((x) => x.status === "canon").slice(0, MAX_INDEX_ENTRIES)) {
    const line = e.summary.trim() ? `${e.name} — ${e.summary.trim()}` : e.name;
    byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), line]);
  }
  const index = [...byKind]
    .map(([kind, lines]) => `### ${KIND_LABEL[kind] ?? kind}\n${lines.map((l) => `- ${l}`).join("\n")}`)
    .join("\n\n");

  return `Tu rédiges la page d'accueil d'un univers de jeu de rôle, dans l'atelier de son auteur : la VUE D'ENSEMBLE qu'il lit et relit avant de plonger dans le détail des fiches. Elle doit être agréable à lire, juste, et donner envie d'y revenir.

Univers : « ${title} »

<bible>
${canon || "(bible vide)"}
</bible>

<codex>
${index || "(aucune fiche)"}
</codex>

Écris en français, au présent, d'une plume sobre et évocatrice, sans emphase publicitaire. Tout vient de la bible et du codex : n'invente rien. L'auteur connaît ses secrets — tu peux les nommer.

- tagline : une phrase d'accroche, 20 mots au plus, qui dit ce qui rend cet univers singulier.
- pitch : un paragraphe de 3 à 5 phrases : le monde, ce qui s'y joue, ce qu'on y vit en jouant.
- parts : de 3 à 6 parties CHOISIES POUR CET UNIVERS — pas un plan générique. Demande-toi ce qu'un lecteur doit saisir pour l'avoir en tête : les forces en présence pour une intrigue politique, ce qui menace pour un récit de survie, la magie et son prix si elle structure tout, les lieux s'ils sont le cœur du voyage, l'ambiance si c'est elle qui prime… Pour chacune :
  - title : court et parlant, propre à l'univers (« Les maisons du fleuve », plutôt que « Factions ») ;
  - icon : celle qui lui va le mieux parmi la liste ;
  - body_md : 60 à 150 mots, markdown léger (gras, italique, listes courtes) ;
  - entries : les noms EXACTS des fiches du codex que la partie met en avant (0 à 6), tels qu'écrits dans <codex>.
- threads : 2 à 5 pistes ouvertes pour l'auteur — questions que la bible laisse en suspens, tensions à développer, ce qui manque pour jouer. Une phrase chacune.`;
}

/** Valide la sortie du modèle ; null si elle est inexploitable. */
export function parseOverview(payload: unknown, knownNames: Set<string>, now: number): Overview | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const tagline = str(p.tagline, 300);
  const pitch = str(p.pitch, 2000);
  if (!tagline || !pitch || !Array.isArray(p.parts)) return null;
  const parts: OverviewPart[] = [];
  for (const raw of p.parts.slice(0, 6)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const title = str(r.title, 120);
    const body = str(r.body_md, 3000);
    if (!title || !body) continue;
    const icon = (PART_ICONS as readonly string[]).includes(r.icon as string) ? (r.icon as PartIcon) : "feather";
    const entries = Array.isArray(r.entries)
      ? [...new Set(r.entries.filter((n): n is string => typeof n === "string" && knownNames.has(n.trim())).map((n) => n.trim()))].slice(0, 6)
      : [];
    parts.push({ title, icon, body_md: body, entries });
  }
  if (!parts.length) return null;
  const threads = Array.isArray(p.threads)
    ? p.threads.map((t) => str(t, 400)).filter(Boolean).slice(0, 6)
    : [];
  return { tagline, pitch, parts, threads, generated_at: now };
}

export function readOverview(json: string | null | undefined): Overview | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Overview;
  } catch {
    return null;
  }
}

/** Un appel, streamé (long, il serait coupé par le runtime sinon). */
export async function generateOverview(
  apiKey: string,
  title: string,
  canonMd: string,
  entries: EntryRow[],
): Promise<Overview> {
  const client = new Anthropic({ apiKey });
  const stream = client.beta.messages.stream({
    model: OVERVIEW_MODEL,
    betas: [FALLBACK_BETA],
    fallbacks: [{ model: OVERVIEW_FALLBACK }],
    max_tokens: 16000,
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: OVERVIEW_OUTPUT_SCHEMA },
    },
    messages: [{ role: "user", content: buildOverviewPrompt(title, canonMd, entries) }],
  });
  let response;
  try {
    response = await stream.finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.APIError) throw new Error(`overview_api_error (${err.status}: ${err.message})`);
    throw err;
  }
  if (response.stop_reason === "refusal") throw new Error("overview_refused");
  if (response.stop_reason === "max_tokens") throw new Error("overview_truncated");
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`overview_invalid_json (len=${text.length})`);
  }
  const names = new Set(entries.filter((e) => e.status === "canon").map((e) => e.name));
  const overview = parseOverview(payload, names, Date.now());
  if (!overview) throw new Error("overview_invalid_payload");
  return overview;
}
