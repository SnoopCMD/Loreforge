// Description des images du codex pour le MJ.
//
// Le MJ ne voit pas les images : un portrait ou un décor ne lui sert que décrit
// en mots. Chaque image de fiche est donc décrite une fois par un appel vision,
// et la description est rangée à côté de la clé R2 qu'elle décrit. La fiche que
// lit le MJ la reprend (« D'après son image : … »).
//
// Tout est best-effort : une description ratée ne bloque ni l'envoi d'une
// image, ni la création d'une partie. Elle sera retentée au prochain passage.

import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "../env";
import { toBase64, VISION_MEDIA_TYPES } from "../bibles/moodboard-ai";
import type { CodexKind } from "./kinds";

/** Modèle de la narration : il lit les images, et c'est lui que la description sert. */
export const DESCRIBE_MODEL = "claude-sonnet-5";

/** L'API vision refuse une image de plus de 5 Mo une fois encodée en base64. */
export const MAX_DESCRIBED_BYTES = Math.floor((5 * 1024 * 1024 * 3) / 4) - 1024;

/** Images décrites en parallèle, et au plus par passage. */
const CONCURRENCY = 4;
const MAX_PER_PASS = 40;
const MAX_DESCRIPTION_CHARS = 1500;

const KIND_FOCUS: Record<CodexKind, string> = {
  character:
    "silhouette, visage, tenue, couleurs, accessoires, posture et expression ; tout objet ou trait qui dit quelque chose de ses pouvoirs",
  location: "lieu, échelle, architecture, matières, lumière, atmosphère, détails remarquables",
  faction: "emblèmes, couleurs, tenues, signes distinctifs, attitude des membres",
  item: "forme, taille, matières, couleurs, marques, état",
  quest: "ce que l'image montre de l'enjeu : lieux, personnages, objets",
  concept: "ce que l'image montre et ce qu'elle évoque",
  rule: "ce que l'image montre et ce qu'elle évoque",
};

export function buildDescribePrompt(entry: { kind: CodexKind; name: string; summary: string }): string {
  const focus = KIND_FOCUS[entry.kind] ?? "ce que l'image montre";
  return [
    `Cette image illustre la fiche « ${entry.name} » d'un univers de jeu de rôle.`,
    entry.summary ? `Résumé de la fiche : ${entry.summary}` : null,
    "",
    "Décris ce que l'image MONTRE, pour un maître du jeu qui ne la verra jamais",
    "et devra pourtant décrire cette entité à ses joueurs de façon fidèle.",
    `Attache-toi à : ${focus}.`,
    "Un seul paragraphe en français, 60 à 120 mots, concret et visuel.",
    "N'invente ni nom, ni histoire, ni pouvoir que l'image ne montre pas ; ne",
    "commente pas le style de l'illustration ni sa qualité. Pas de titre, pas",
    "de préambule : la description seule.",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

interface DescribableRow {
  id: string;
  bible_id: string;
  kind: CodexKind;
  name: string;
  summary: string;
  image_r2_key: string;
  image_content_type: string | null;
}

/** Décrit une image et range la description. Renvoie la description, ou null. */
export async function describeEntryImage(env: Env, row: DescribableRow): Promise<string | null> {
  if (!env.ANTHROPIC_API_KEY) return null;
  const type = (row.image_content_type ?? "").toLowerCase();
  if (!(VISION_MEDIA_TYPES as readonly string[]).includes(type)) return null;
  const object = await env.BUCKET.get(row.image_r2_key);
  if (!object) return null;
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_DESCRIBED_BYTES) return null;

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const response = await client.messages.create(
    {
      model: DESCRIBE_MODEL,
      max_tokens: 1500,
      output_config: { effort: "low" },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: type as (typeof VISION_MEDIA_TYPES)[number],
                data: toBase64(bytes),
              },
            },
            { type: "text", text: buildDescribePrompt(row) },
          ],
        },
      ],
    },
    { maxRetries: 1 },
  );
  if (response.stop_reason === "refusal") return null;
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_DESCRIPTION_CHARS);
  if (!text) return null;

  // Seulement si l'image n'a pas changé entre-temps : la description d'une
  // image remplacée ne doit pas s'accrocher à la nouvelle. updated_at reste :
  // il versionne l'URL de l'image, et la fiche, elle, n'a pas changé.
  await env.DB.prepare(
    `UPDATE codex_entries SET image_description = ?, image_described_key = ?
     WHERE id = ? AND bible_id = ? AND image_r2_key = ?`,
  )
    .bind(text, row.image_r2_key, row.id, row.bible_id, row.image_r2_key)
    .run();
  return text;
}

/**
 * Décrit les images d'une bible qui n'ont pas encore de description pour leur
 * image actuelle. Renvoie le nombre d'images décrites.
 */
export async function describeMissingImages(env: Env, bibleId: string): Promise<number> {
  if (!env.ANTHROPIC_API_KEY) return 0;
  const { results } = await env.DB.prepare(
    `SELECT id, bible_id, kind, name, summary, image_r2_key, image_content_type
     FROM codex_entries
     WHERE bible_id = ? AND image_r2_key IS NOT NULL
       AND (image_described_key IS NULL OR image_described_key != image_r2_key)
     ORDER BY updated_at DESC LIMIT ?`,
  )
    .bind(bibleId, MAX_PER_PASS)
    .all<DescribableRow>();
  let done = 0;
  for (let i = 0; i < results.length; i += CONCURRENCY) {
    const batch = results.slice(i, i + CONCURRENCY);
    const outcomes = await Promise.allSettled(batch.map((row) => describeEntryImage(env, row)));
    outcomes.forEach((o, j) => {
      if (o.status === "fulfilled" && o.value) done += 1;
      if (o.status === "rejected") {
        console.error(`[codex] description d'image ratée ${batch[j].id} :`, o.reason);
      }
    });
  }
  if (results.length) console.log(`[codex] images décrites (${bibleId}) : ${done}/${results.length}`);
  return done;
}
