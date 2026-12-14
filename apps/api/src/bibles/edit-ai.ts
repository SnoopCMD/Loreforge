// L'IA qui propose des modifications ciblées de la bible (R5) : intégrer une
// information (élément à trancher, réponse de l'auteur), tirer d'une session
// d'écriture ce qu'elle a établi, ou relire une section pour y trouver doublons,
// contradictions et passages flous. Elle ne réécrit jamais une section entière :
// elle désigne des passages exacts (format de ./edits), que le serveur vérifie
// et que l'auteur relit avant toute écriture.

import Anthropic from "@anthropic-ai/sdk";
import { cleanEdits, linkTargets, normalizeLinks, type Edit } from "./edits";
import type { SectionRow } from "./sections";
import type { EntryRow } from "../codex/db";
import { cleanEntryEdits, describeEntries, ENTRY_RULES, type EntryEdit } from "./entry-edits";

export const EDIT_MODEL = "claude-sonnet-5-5";
const EDIT_FALLBACK = "claude-sonnet-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Plans d'intégration et analyses, par auteur et par jour. */
export const MAX_EDIT_PLANS_PER_DAY = 40;
/** Texte de bible envoyé en entier au modèle ; au-delà, le plan des sections seulement. */
const MAX_BIBLE_CHARS = 150_000;
const MAX_INPUT_CHARS = 40_000;

export type FindingKind = "integration" | "doublon" | "contradiction" | "flou" | "renvoi" | "forme" | "fiche";

export interface Finding {
  kind: FindingKind;
  title: string;
  explanation: string;
  edits: Edit[];
  /** Fiches du codex à mettre à jour (ou créer) avec ces modifications. */
  entry_updates: EntryEdit[];
}

export interface EditPlan {
  summary: string;
  findings: Finding[];
}

const EDIT_ITEM = {
  type: "object",
  additionalProperties: false,
  required: ["section_id", "op", "find", "text", "reason", "new_title"],
  properties: {
    section_id: { type: "string" },
    op: { type: "string", enum: ["replace", "insert_after", "append", "new_section"] },
    find: { type: "string" },
    text: { type: "string" },
    reason: { type: "string" },
    new_title: { type: "string" },
  },
} as const;

const ENTRY_ITEM = {
  type: "object",
  additionalProperties: false,
  required: ["entry_id", "kind", "name", "summary", "fields", "aliases_add", "reason"],
  properties: {
    entry_id: { type: "string" },
    kind: { type: "string" },
    name: { type: "string" },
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
    aliases_add: { type: "array", items: { type: "string" } },
    reason: { type: "string" },
  },
} as const;

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "findings"],
  properties: {
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "title", "explanation", "edits", "entry_updates"],
        properties: {
          kind: { type: "string", enum: ["integration", "doublon", "contradiction", "flou", "renvoi", "forme", "fiche"] },
          title: { type: "string" },
          explanation: { type: "string" },
          edits: { type: "array", items: EDIT_ITEM },
          entry_updates: { type: "array", items: ENTRY_ITEM },
        },
      },
    },
  },
} as const;

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 3),
  );

/**
 * La bible telle que le modèle la lit : chaque section avec son identifiant.
 * Si elle dépasse le budget, les sections les plus proches de `focus` passent
 * en entier, les autres par leurs seuls intertitres.
 */
export function describeBible(sections: SectionRow[], focus: string, mustInclude: string[] = []): string {
  const writable = sections.filter((s) => s.kind !== "folder");
  const total = writable.reduce((n, s) => n + s.content_md.length, 0);
  let full: Set<string>;
  if (total <= MAX_BIBLE_CHARS) {
    full = new Set(writable.map((s) => s.id));
  } else {
    const f = words(focus);
    const scored = writable
      .map((s) => {
        let hits = 0;
        for (const w of words(s.content_md)) if (f.has(w)) hits++;
        return { s, score: mustInclude.includes(s.id) ? Infinity : hits };
      })
      .sort((a, b) => b.score - a.score);
    full = new Set();
    let budget = MAX_BIBLE_CHARS;
    for (const { s } of scored) {
      if (s.content_md.length > budget && !mustInclude.includes(s.id)) continue;
      budget -= s.content_md.length;
      full.add(s.id);
    }
  }
  return writable
    .map((s) => {
      const body = s.content_md.trim();
      if (full.has(s.id)) return `[${s.id}] « ${s.title} »\n<<<\n${body || "(section vide)"}\n>>>`;
      const heads = body
        .split("\n")
        .filter((l) => /^#{1,6}\s/.test(l))
        .join("\n");
      return `[${s.id}] « ${s.title} » (texte non fourni, plan seulement ; ne la modifie pas)\n${heads || "(sans intertitre)"}`;
    })
    .join("\n\n");
}

const EDIT_RULES = `FORMAT DES MODIFICATIONS — tu ne réécris jamais une section entière :
- "replace" : "find" est un passage EXISTANT, recopié caractère pour caractère
  (ponctuation, gras ** compris), assez long pour n'apparaître qu'une fois
  (une phrase entière, un paragraphe, un élément de liste). "text" le remplace.
  "text" vide = supprimer le passage.
- "insert_after" : "find" est un passage existant ; "text" est inséré comme
  nouveau bloc juste après le paragraphe (ou la liste) qui le contient.
- "append" : "text" est ajouté en fin de section ("find" vide). Dernier recours.
- "new_section" : "section_id" vide, "new_title" le titre ; seulement si
  aucune section existante ne peut accueillir le texte.
- Les champs inutiles sont des chaînes vides. "reason" dit en une phrase,
  pour l'auteur, ce que la modification change.
- Ne modifie que les sections dont le texte t'est fourni.

ÉCRITURE :
- Fonds l'information là où elle a sa place : réécris le paragraphe qui traite
  déjà du sujet plutôt que d'en ajouter un à côté. Si la bible dit déjà la même
  chose, ne l'ajoute pas ; si elle le dit autrement, réécris pour n'avoir
  qu'une version. Jamais de répétition.
- Garde la voix, le temps et la mise en forme de l'auteur. Aucune mention de
  provenance (« d'après la session », « ajouté le… »).
- Une entité a son bloc « ### Nom » dans la section de son type (Personnages,
  Factions, Géographie…), ses sous-parties en « #### ». Ce qui la concerne va
  dans son bloc ; une entité nouvelle reçoit un nouveau bloc « ### Nom ».
- Une note ouverte (« À développer : … », « Piste : … », « à trancher ») que
  l'information comble est remplacée par ce qu'elle réclamait.
- LIENS INTERNES : quand le texte renvoie à un autre endroit de la bible
  (« voir … », une entité qui a son bloc ailleurs, une notion expliquée dans
  une autre section), fais-en un lien : [texte](#bible:Titre de section) ou
  [texte](#bible:Titre de section/Intertitre), titres écrits en clair et
  exactement comme dans la bible. Un lien par notion et par passage, à sa
  première mention ; jamais vers le passage où l'on se trouve. Garde les liens
  déjà présents tels quels.`;

function clamp(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}\n[…]`;
}

export function buildIntegratePrompt(title: string, sections: SectionRow[], info: string, origin: string, entries: EntryRow[] = []): string {
  return `Tu tiens la bible de l'univers « ${title} ». Une information doit y entrer :
${origin}

INFORMATION À INTÉGRER :
<<<
${clamp(info.trim(), MAX_INPUT_CHARS)}
>>>

LA BIBLE (identifiant de section entre crochets) :
${describeBible(sections, info)}

${describeEntries(entries, info)}

${EDIT_RULES}

${ENTRY_RULES}

Renvoie un "summary" d'une phrase et des "findings" de genre "integration" :
un par idée distincte de l'information, chacun avec ses modifications. Si
l'information est déjà entièrement dans la bible, renvoie une liste vide et
dis-le dans "summary".`;
}

export function buildWritingPrompt(
  title: string,
  sections: SectionRow[],
  transcript: string,
  entries: EntryRow[] = [],
  instruction = "",
): string {
  return `Tu tiens la bible de l'univers « ${title} ». L'auteur vient d'avoir une
session d'écriture avec son partenaire. Tire-en ce qui doit rejoindre la bible.

SESSION :
<<<
${clamp(transcript, MAX_INPUT_CHARS)}
>>>

LA BIBLE (identifiant de section entre crochets) :
${describeBible(sections, transcript)}

${describeEntries(entries, transcript)}

CE QUI DOIT REJOINDRE LA BIBLE — sois exhaustif, rien d'établi ne doit se perdre :
- Chaque réponse de l'AUTEUR est une décision, même courte, même si le
  partenaire enchaîne ensuite sur une autre question : noms, liens, caractère,
  origine, histoire, événements, dates et âges, motivations, règles.
- Les passages rédigés par le PARTENAIRE (souvent en citation « > ») que
  l'auteur a validés ou corrigés sont le texte à reprendre : prends la DERNIÈRE
  version de chaque passage, corrigée par ce que l'auteur a dit ensuite (une
  correction de l'auteur l'emporte toujours sur la proposition du partenaire).
- Ce qui reste de côté : les questions encore sans réponse et les suggestions
  du partenaire que l'auteur n'a pas reprises. Une question ouverte importante
  peut être notée comme « piste » si la bible a un endroit pour ça.
- Remplace ce que la session rend faux ou dépassé (ex. un rôle « fixe » devenu
  interchangeable, un statut « concept » devenu développé) au lieu d'ajouter
  à côté.
- Une entité développée a son bloc « ### Nom » : complète-le avec des
  sous-parties si elles manquent (caractère, origine, histoire…), plutôt que
  d'éparpiller l'information.
- Mets aussi à jour la ou les fiches concernées (rôle, motivation, voix,
  secret, résumé…) : une session qui développe une entité change presque
  toujours sa fiche.

Avant de répondre, relis la session réplique par réplique et vérifie que
chaque décision de l'auteur est couverte par une modification.
${instruction ? `\nL'AUTEUR A RELU UN PREMIER PLAN ET PRÉCISE — cela fait foi :\n${instruction}\n` : ""}
${EDIT_RULES}

${ENTRY_RULES}

Renvoie un "summary" d'une phrase et des "findings" de genre "integration" :
un par idée établie (titre court), chacun avec ses modifications.`;
}

export function buildAnalyzePrompt(title: string, sections: SectionRow[], target: SectionRow, entries: EntryRow[] = []): string {
  return `Tu relis la bible de l'univers « ${title} » pour son auteur. Section à
relire : « ${target.title} » [${target.id}]. Les autres sections sont là pour
repérer doublons et contradictions avec elles.

LA BIBLE (identifiant de section entre crochets) :
${describeBible(sections, target.content_md, [target.id])}

${describeEntries(entries, target.content_md)}

Cherche dans la section relue :
- "doublon" : une même information dite deux ou trois fois (souvent des ajouts
  successifs qui redisent ce qui était déjà écrit). Corrige en gardant une seule
  version, la plus complète, fondue au bon endroit ; supprime les autres.
- "contradiction" : deux passages incompatibles (dans la section, ou avec une
  autre section). Si l'auteur doit trancher, explique les deux versions et ne
  propose aucune modification.
- "flou" : un passage vague, inachevé ou qui laisse une question en suspens
  sans le dire. Propose une formulation seulement si la bible permet de la
  trancher ; sinon explique ce qui manque, sans modification.
- "renvoi" : une référence à un élément introuvable (« voir X », « (§6) »
  vers un endroit qui n'existe plus ou plus sous ce nom).
- "forme" : un problème de structure (entité sans son bloc « ### Nom »,
  intertitres de niveau incohérent, liste cassée).
- "fiche" : une fiche du codex qui ne dit plus ce que dit la section (champ
  périmé, contredit, vide alors que la section le renseigne, résumé en
  retard). Corrige la fiche avec "entry_updates" (son identifiant entre
  crochets dans "entry_id"), sans toucher la bible : un constat "fiche" sans
  "entry_updates" est inutile.

Propose toujours la correction quand la bible permet de la faire (doublon à
fusionner, titres à remettre à niveau, renvoi à réparer, fiche à compléter) ;
ne laisse sans modification que ce que seul l'auteur peut trancher.

N'invente rien : chaque constat doit pouvoir se vérifier dans le texte. Ne
signale pas les choix de style de l'auteur. Classe les constats du plus utile
au moins utile ; une section saine peut n'en avoir aucun.

${EDIT_RULES}

${ENTRY_RULES}

Renvoie un "summary" d'une phrase sur l'état de la section, et les "findings".`;
}

const TIMELINE_FORMAT = `FORMAT DE FRISE de la section Chronologie :
- une ère (ou grande période) = un intertitre « ### Nom de l'ère », suivi d'un
  repère entre parenthèses s'il est connu : « ### La Libération (1692 – 1750) » ;
- un événement = un élément de liste « - **Date — Titre** — description »,
  ou « - **Titre** — description » quand la date est inconnue (n'invente
  jamais de date) ;
- ères et événements dans l'ordre chronologique ; la période où se passe
  l'histoire est nommée comme telle (« présent », « aujourd'hui ») ;
- un texte qui décrit une ère sans être un événement reste en paragraphe sous
  son intertitre ; les questions ouvertes restent, en lignes « ❓ … ».`;

/** Section qui porte la chronologie, si elle existe. */
export function chronologySection(sections: SectionRow[]): SectionRow | null {
  return sections.find((s) => s.kind !== "folder" && /chronolog/i.test(s.title)) ?? null;
}

export function buildTimelinePrompt(
  title: string,
  sections: SectionRow[],
  mode: "format" | "gather",
  entries: EntryRow[] = [],
): string {
  const chrono = chronologySection(sections);
  const target = chrono ? `« ${chrono.title} » [${chrono.id}]` : "(aucune : crée-la avec une modification new_section titrée « Chronologie »)";
  const task =
    mode === "format"
      ? `Mets la section chronologique ${target} au format de frise ci-dessous.
Garde TOUT ce qu'elle dit, mot pour mot autant que possible : tu réorganises
et tu balises, tu n'élagues pas et tu n'ajoutes rien qui ne soit dans la
bible. Remplace les passages existants (op "replace") bloc par bloc ; un
passage déjà au format ne bouge pas. Ne modifie aucune autre section.`
      : `Cherche dans les AUTRES sections de la bible les événements situés dans
le temps (une date, une époque, « il y a deux siècles », « pendant la guerre »…)
qui manquent à la section chronologique ${target}. Ajoute chacun au bon
endroit de la chronologie (op "insert_after" après l'événement qui le précède,
ou dans l'ère qui le contient), au format de frise, en une phrase ou deux qui
résument sans recopier. Ne modifie aucune autre section, et n'ajoute rien que
la chronologie dit déjà. Un "finding" par événement ajouté, titré par
l'événement.`;
  return `Tu tiens la bible de l'univers « ${title} ».

${task}

${TIMELINE_FORMAT}

LA BIBLE (identifiant de section entre crochets) :
${describeBible(sections, chrono?.content_md ?? "chronologie", chrono ? [chrono.id] : [])}

${describeEntries(entries, chrono?.content_md ?? "")}

${EDIT_RULES}

${ENTRY_RULES}

Renvoie un "summary" d'une phrase et des "findings" de genre "forme" (mise
au format) ou "integration" (événement ajouté).`;
}

/**
 * Correction d'un constat resté sans modification (structure à refondre,
 * contradiction tranchée par l'auteur, fiche à reprendre…) : on repart du
 * constat et, s'il y en a une, de la décision de l'auteur.
 */
export function buildFixPrompt(
  title: string,
  sections: SectionRow[],
  target: SectionRow | null,
  finding: { kind: string; title: string; explanation: string },
  instruction: string,
  entries: EntryRow[] = [],
): string {
  const focus = `${finding.title}\n${finding.explanation}\n${instruction}\n${target?.content_md ?? ""}`;
  return `Tu tiens la bible de l'univers « ${title} ». En relisant${target ? ` la section « ${target.title} » [${target.id}]` : ""},
un relecteur a fait ce constat, sans proposer de correction :

CONSTAT (${finding.kind}) : ${finding.title}
${finding.explanation}
${instruction ? `\nDÉCISION DE L'AUTEUR — elle fait foi, applique-la :\n${instruction}\n` : ""}
Propose les modifications qui règlent ce constat : réécris, fusionne, déplace
ou supprime les passages concernés dans la bible, et mets à jour les fiches
du codex concernées ("entry_updates"). Une fusion garde toute l'information
des deux versions, en un seul endroit ; ce qui est supprimé ailleurs ne doit
rien perdre. Si le constat oppose deux versions et que l'auteur n'a pas
tranché, retiens la plus récente ou la plus détaillée, et dis-le dans
"reason".

LA BIBLE (identifiant de section entre crochets) :
${describeBible(sections, focus, target ? [target.id] : [])}

${describeEntries(entries, focus)}

${EDIT_RULES}

${ENTRY_RULES}

Renvoie un "summary" d'une phrase et UN seul "finding" (même genre, même
titre) qui porte toutes les modifications.`;
}

/** Valide la sortie du modèle (identifiants de section connus, modifications propres). */
export function parseEditPlan(payload: unknown, sections: SectionRow[]): EditPlan | null {
  if (typeof payload !== "object" || payload === null) return null;
  const raw = payload as { summary?: unknown; findings?: unknown };
  if (!Array.isArray(raw.findings)) return null;
  const ids = new Set(sections.filter((s) => s.kind !== "folder").map((s) => s.id));
  const targets = linkTargets(
    sections,
    raw.findings.flatMap((f) => ((f as { edits?: Array<{ new_title?: unknown }> })?.edits ?? []).map((e) => (typeof e?.new_title === "string" ? e.new_title : ""))),
  );
  const kinds = new Set(["integration", "doublon", "contradiction", "flou", "renvoi", "forme", "fiche"]);
  const findings: Finding[] = [];
  for (const item of raw.findings.slice(0, 20)) {
    const f = (item ?? {}) as Record<string, unknown>;
    const edits = (cleanEdits(f.edits) ?? [])
      .filter((e) => e.op === "new_section" || ids.has(e.section_id))
      .map((e) => ({ ...e, text: normalizeLinks(e.text, targets) }));
    const title = typeof f.title === "string" ? f.title.trim().slice(0, 160) : "";
    if (!title) continue;
    findings.push({
      kind: (kinds.has(f.kind as string) ? f.kind : "integration") as FindingKind,
      title,
      explanation: typeof f.explanation === "string" ? f.explanation.trim().slice(0, 1200) : "",
      edits,
      entry_updates: cleanEntryEdits(f.entry_updates),
    });
  }
  return { summary: typeof raw.summary === "string" ? raw.summary.trim().slice(0, 600) : "", findings };
}

export async function runEditPlan(apiKey: string, prompt: string, sections: SectionRow[]): Promise<EditPlan> {
  const client = new Anthropic({ apiKey });
  const stream = client.beta.messages.stream({
    model: EDIT_MODEL,
    betas: [FALLBACK_BETA],
    fallbacks: [{ model: EDIT_FALLBACK }],
    max_tokens: 16000,
    output_config: { effort: "medium", format: { type: "json_schema", schema: PLAN_SCHEMA } },
    messages: [{ role: "user", content: prompt }],
  });
  let response;
  try {
    response = await stream.finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.APIError) throw new Error(`edit_api_error (${err.status}: ${err.message})`);
    throw err;
  }
  if (response.stop_reason === "refusal") throw new Error("edit_refused");
  if (response.stop_reason === "max_tokens") throw new Error("edit_truncated");
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`edit_invalid_json (len=${text.length})`);
  }
  const plan = parseEditPlan(payload, sections);
  if (!plan) throw new Error("edit_invalid_payload");
  return plan;
}
