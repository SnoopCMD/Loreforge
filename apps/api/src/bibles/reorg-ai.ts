// Plan de réorganisation d'une bible (R5) : l'IA lit le PLAN de la bible
// (un bloc par ligne, avec ses premiers mots) et dit où ranger chaque bloc.
// Elle ne voit ni ne produit le texte : reorg.ts le déplace mot pour mot.

import Anthropic from "@anthropic-ai/sdk";
import { MAX_EXTRA_SECTIONS, outlineForAi, V2_TARGETS, type Node, type Plan } from "./reorg";

export const REORG_MODEL = "claude-sonnet-5-5";
const REORG_FALLBACK = "claude-sonnet-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Réorganisations par auteur et par jour. */
export const MAX_REORGS_PER_DAY = 5;

const REORG_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["extra_sections", "moves"],
  properties: {
    extra_sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "title"],
        properties: { key: { type: "string" }, title: { type: "string" } },
      },
    },
    moves: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "section", "under"],
        properties: {
          id: { type: "string" },
          section: { type: "string" },
          under: { type: ["string", "null"] },
        },
      },
    },
  },
} as const;

export function buildReorgPrompt(
  title: string,
  nodes: Node[],
  entries: Array<{ kind: string; name: string }>,
): string {
  const targets = V2_TARGETS.map((t) => `- ${t.key} : « ${t.title} »`).join("\n");
  const byKind = new Map<string, string[]>();
  for (const e of entries) byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e.name]);
  const codex = [...byKind].map(([k, names]) => `- ${k} : ${names.join(", ")}`).join("\n") || "(aucune fiche)";
  return `Tu réorganises la bible de l'univers « ${title} » pour un atelier d'écriture qui range le savoir par type : une section par type, et dans chaque section un bloc par entité (un personnage, un lieu, une faction…), que l'auteur ouvre comme un dossier.

Tu ne vois que le PLAN de la bible : un bloc par ligne (identifiant, [titre|fiche|texte], intitulé, taille, premiers mots), indenté sous son bloc parent. Tu ne réécris rien : tu dis seulement où va chaque bloc. Le texte sera déplacé mot pour mot.

SECTIONS CIBLES (clé : titre) :
${targets}
Tu peux ajouter au plus ${MAX_EXTRA_SECTIONS} sections libres (extra_sections : clé courte en minuscules, titre) pour un ensemble cohérent qui ne rentre dans aucune (par exemple « Peuples & créatures »). N'en crée que si elles regroupent plusieurs blocs.

FICHES DE L'ATELIER (pour reconnaître les entités) :
${codex}

RÈGLES :
- Donne un déplacement (moves) pour CHAQUE bloc sans parent, et pour chaque bloc enfant qui doit quitter son parent. Un enfant sans déplacement suit son parent.
- Une entité (personnage, lieu, faction, objet, trame) doit finir en bloc à part dans la section de son type : déplace explicitement son titre ou sa « fiche » (paragraphe « **Nom** — … ») vers cette section, même si son parent va ailleurs. Toute « fiche » que tu ranges explicitement devient un bloc titré « ### Nom », même si elle reste dans la même section que son parent (les lieux nommés d'une liste deviennent ainsi chacun un bloc de géographie).
- Les sous-parties d'un bloc d'entité (Parcours, Nœuds à exploiter…) restent avec lui : ne les déplace pas.
- under : pour regrouper plusieurs blocs racines d'une même section sous un titre commun qui n'existe pas encore — par exemple le fonctionnement d'un ordre (« 6.1 Fonctionnement », « 6.2 Mortalité »…) sous « Les Gardiens » dans factions. Utilise de préférence le nom exact d'une fiche. Sinon null.
- Les blocs de pure intendance (versions, sommaire, notes de travail, questions en suspens) vont dans notes ; le pitch dans intro ; thèmes, ton et direction artistique dans tone ; la magie, les lois du monde et les concepts dans cosmology ; l'histoire datée dans chronology.
- Un titre de chapitre vide (« 3. LE MONDE », « 10. PERSONNAGES ») suit le contenu qu'il annonçait.
- N'invente aucun identifiant.

PLAN DE LA BIBLE :
${outlineForAi(nodes)}`;
}

export function parsePlan(payload: unknown, nodes: Node[]): Plan | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { extra_sections?: unknown; moves?: unknown };
  if (!Array.isArray(p.moves)) return null;
  const ids = new Set(nodes.map((n) => n.id));
  const extra = (Array.isArray(p.extra_sections) ? p.extra_sections : [])
    .map((x) => x as { key?: unknown; title?: unknown })
    .filter((x) => typeof x.key === "string" && typeof x.title === "string")
    .map((x) => ({ key: String(x.key).toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24), title: String(x.title).trim() }))
    .filter((x) => x.key && x.title && !V2_TARGETS.some((t) => t.key === x.key))
    .slice(0, MAX_EXTRA_SECTIONS);
  const keys = new Set([...V2_TARGETS.map((t) => t.key), ...extra.map((x) => x.key)]);
  const moves = p.moves
    .map((m) => m as { id?: unknown; section?: unknown; under?: unknown })
    .filter((m) => typeof m.id === "string" && ids.has(m.id) && typeof m.section === "string" && keys.has(m.section))
    .map((m) => ({
      id: m.id as string,
      section: m.section as string,
      under: typeof m.under === "string" && m.under.trim() ? m.under.trim().slice(0, 120) : null,
    }));
  return { moves, extra_sections: extra };
}

export async function planReorg(
  apiKey: string,
  title: string,
  nodes: Node[],
  entries: Array<{ kind: string; name: string }>,
): Promise<Plan> {
  const client = new Anthropic({ apiKey });
  const stream = client.beta.messages.stream({
    model: REORG_MODEL,
    betas: [FALLBACK_BETA],
    fallbacks: [{ model: REORG_FALLBACK }],
    max_tokens: 16000,
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: REORG_OUTPUT_SCHEMA },
    },
    messages: [{ role: "user", content: buildReorgPrompt(title, nodes, entries) }],
  });
  let response;
  try {
    response = await stream.finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.APIError) throw new Error(`reorg_api_error (${err.status}: ${err.message})`);
    throw err;
  }
  if (response.stop_reason === "refusal") throw new Error("reorg_refused");
  if (response.stop_reason === "max_tokens") throw new Error("reorg_truncated");
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`reorg_invalid_json (len=${text.length})`);
  }
  const plan = parsePlan(payload, nodes);
  if (!plan) throw new Error("reorg_invalid_payload");
  return plan;
}
