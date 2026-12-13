// Extraction assistée du codex : un passage de Claude Haiku 5.5 lit les
// sections de la bible et en tire des entrées typées, en brouillon. L'auteur
// valide en lot ; rien n'est inventé, rien n'est réécrit dans ses sections.
//
// Coût : les sections partent par paquets (~24k caractères), en effort bas,
// avec une sortie JSON contrainte. Une bible moyenne tient en un ou deux
// appels — un passage unique par bible, relancé seulement à la demande.

import Anthropic from "@anthropic-ai/sdk";
import {
  cleanAliases,
  cleanFields,
  isCodexKind,
  KINDS,
  MAX_NAME,
  MAX_SUMMARY,
  type CodexKind,
  type FieldValues,
} from "./kinds";

export const EXTRACT_MODEL = "claude-haiku-5-5";

const CHUNK_CHARS = 24_000;
const MAX_PARALLEL = 3;
const MAX_LINKS_PER_ENTRY = 12;

export interface ExtractSource {
  id: string | null;
  title: string;
  content_md: string;
}

export interface ExtractedEntry {
  kind: CodexKind;
  name: string;
  aliases: string[];
  summary: string;
  fields: FieldValues;
  links: Array<{ target: string; relation: string }>;
  source_id: string | null;
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["entries"],
  properties: {
    entries: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "name", "aliases", "summary", "fields", "links", "source"],
        properties: {
          kind: { type: "string", enum: KINDS.map((k) => k.kind) },
          name: { type: "string" },
          aliases: { type: "array", items: { type: "string" } },
          summary: { type: "string" },
          fields: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["key", "value"],
              properties: { key: { type: "string" }, value: { type: "string" } },
            },
          },
          links: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["target", "relation"],
              properties: { target: { type: "string" }, relation: { type: "string" } },
            },
          },
          source: { type: "integer" },
        },
      },
    },
  },
} as const;

function kindGuide(): string {
  return KINDS.map((k) => {
    const fields = k.fields.map(
      (f) => `    - ${f.key}${f.type === "list" ? " (liste : un élément par ligne)" : ""} : ${f.hint}`,
    );
    return `- ${k.kind} (${k.label})\n${fields.join("\n")}`;
  }).join("\n");
}

const SYSTEM = `Tu structures la bible d'un univers de fiction en codex pour un jeu de rôle.

À partir des sections fournies, liste les entités nommées et importantes :
lieux, personnages, factions, objets, quêtes ou intrigues, concepts, règles.

Règles :
- N'invente rien. Chaque information doit venir du texte. Un champ sur lequel
  le texte ne dit rien est simplement omis.
- Une entité par nom propre ou notion importante ; pas de figurants sans nom,
  pas de doublons (regroupe les variantes de nom dans "aliases").
- "summary" : une ou deux phrases en français, fidèles au texte, qui disent
  ce qu'est l'entité et pourquoi elle compte.
- "fields" : paires clé/valeur, seulement avec les clés prévues pour le type.
- "links" : relations explicites vers d'autres entités du codex, avec
  "target" = le nom exact de l'autre entité et "relation" = un court groupe
  verbal en minuscules (« vit à », « membre de », « gardé par »…).
- "source" : le numéro de la section où l'entité est le mieux décrite.

Types et clés de champs :
${kindGuide()}`;

/** Paquets de sections ≤ CHUNK_CHARS (une section trop longue est coupée). */
function chunkSources(sources: ExtractSource[]): ExtractSource[][] {
  const chunks: ExtractSource[][] = [];
  let current: ExtractSource[] = [];
  let size = 0;
  for (const source of sources) {
    const pieces: ExtractSource[] = [];
    for (let i = 0; i < source.content_md.length; i += CHUNK_CHARS) {
      pieces.push({ ...source, content_md: source.content_md.slice(i, i + CHUNK_CHARS) });
    }
    for (const piece of pieces) {
      if (size + piece.content_md.length > CHUNK_CHARS && current.length) {
        chunks.push(current);
        current = [];
        size = 0;
      }
      current.push(piece);
      size += piece.content_md.length;
    }
  }
  if (current.length) chunks.push(current);
  return chunks;
}

function renderChunk(bibleTitle: string, chunk: ExtractSource[]): string {
  const parts = chunk.map((s, i) => `<section numero="${i}" titre="${s.title.replace(/"/g, "'")}">\n${s.content_md}\n</section>`);
  return `Univers : ${bibleTitle}\n\n${parts.join("\n\n")}`;
}

interface RawEntry {
  kind?: unknown;
  name?: unknown;
  aliases?: unknown;
  summary?: unknown;
  fields?: unknown;
  links?: unknown;
  source?: unknown;
}

/** Valide et normalise la sortie d'un paquet ; ignore toute entrée invalide. */
export function parseExtraction(text: string, chunk: ExtractSource[]): ExtractedEntry[] {
  const payload = JSON.parse(text) as { entries?: RawEntry[] };
  const out: ExtractedEntry[] = [];
  for (const raw of payload.entries ?? []) {
    if (!isCodexKind(raw.kind) || typeof raw.name !== "string") continue;
    const name = raw.name.trim().slice(0, MAX_NAME);
    if (!name) continue;
    const pairs = Array.isArray(raw.fields) ? raw.fields : [];
    const fieldObj: Record<string, string> = {};
    for (const p of pairs) {
      if (p && typeof p.key === "string" && typeof p.value === "string") fieldObj[p.key] = p.value;
    }
    const links = (Array.isArray(raw.links) ? raw.links : [])
      .filter((l): l is { target: string; relation: string } => typeof l?.target === "string")
      .map((l) => ({
        target: l.target.trim().slice(0, MAX_NAME),
        relation: (typeof l.relation === "string" ? l.relation : "").trim().slice(0, 80),
      }))
      .filter((l) => l.target)
      .slice(0, MAX_LINKS_PER_ENTRY);
    const sourceIndex = typeof raw.source === "number" ? raw.source : -1;
    out.push({
      kind: raw.kind,
      name,
      aliases: cleanAliases(raw.aliases, name),
      summary: typeof raw.summary === "string" ? raw.summary.trim().slice(0, MAX_SUMMARY) : "",
      fields: cleanFields(raw.kind, fieldObj),
      links,
      source_id: chunk[sourceIndex]?.id ?? chunk[0]?.id ?? null,
    });
  }
  return out;
}

/** Fusionne les doublons d'un paquet à l'autre (même nom, insensible à la casse). */
export function mergeEntries(lists: ExtractedEntry[][]): ExtractedEntry[] {
  const byName = new Map<string, ExtractedEntry>();
  for (const entry of lists.flat()) {
    const key = entry.name.toLowerCase();
    const prev = byName.get(key);
    if (!prev) {
      byName.set(key, entry);
      continue;
    }
    prev.aliases = cleanAliases([...prev.aliases, ...entry.aliases], prev.name);
    if (!prev.summary) prev.summary = entry.summary;
    for (const [k, v] of Object.entries(entry.fields)) if (!(k in prev.fields)) prev.fields[k] = v;
    prev.links = [...prev.links, ...entry.links].slice(0, MAX_LINKS_PER_ENTRY);
  }
  return [...byName.values()];
}

async function extractChunk(
  client: Anthropic,
  bibleTitle: string,
  chunk: ExtractSource[],
): Promise<ExtractedEntry[]> {
  const message = await client.messages
    .stream({
      model: EXTRACT_MODEL,
      max_tokens: 32000,
      system: SYSTEM,
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: SCHEMA },
      },
      messages: [{ role: "user", content: renderChunk(bibleTitle, chunk) }],
    })
    .finalMessage();
  if (message.stop_reason === "refusal") throw new Error("extraction_refused");
  if (message.stop_reason === "max_tokens") throw new Error("extraction_truncated");
  const text = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  return parseExtraction(text, chunk);
}

/** Lit toutes les sources et renvoie les entrées proposées, dédoublonnées. */
export async function extractCodex(
  apiKey: string,
  bibleTitle: string,
  sources: ExtractSource[],
): Promise<ExtractedEntry[]> {
  const client = new Anthropic({ apiKey });
  const chunks = chunkSources(sources.filter((s) => s.content_md.trim() !== ""));
  const results: ExtractedEntry[][] = [];
  for (let i = 0; i < chunks.length; i += MAX_PARALLEL) {
    const batch = chunks.slice(i, i + MAX_PARALLEL);
    results.push(...(await Promise.all(batch.map((ch) => extractChunk(client, bibleTitle, ch)))));
  }
  return mergeEntries(results);
}
