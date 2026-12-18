// Protocole MJ v2 (refonte R2) : la narration reste du texte streamé, mais le
// tour se termine par un appel d'outil `scene_update` au schéma strict. Ce qui
// passait par des balises glissées dans la prose (jet, Souffle, compétences,
// faits, régime de tour, rupture, inventions) et par un bloc d'options à puces
// voyage désormais dans un objet typé.
//
// Logique pure, testable unitairement. Le DO convertit la scène en
// GmTagEvent : toute la logique d'état existante (Souffle, compétences,
// faits, jets) est réutilisée telle quelle, et l'ancien front — qui lit les
// options dans la narration — reçoit un bloc de puces rendu depuis `choices`.

import type Anthropic from "@anthropic-ai/sdk";
import type { GmTagEvent } from "./tags";
import {
  DIFFICULTIES,
  normalizeRollRequest,
  ROLL_BONUS_SOURCES,
  SKILL_TIERS,
  STANCES,
  type RollRequest,
} from "./rules";
import {
  ITEM_CHANGES,
  QUEST_STATUSES,
  type ItemChange,
  type ItemUpdate,
  type QuestStatus,
  type QuestUpdate,
} from "./journal";

export const SCENE_TOOL_NAME = "scene_update";

export const HOTSPOT_KINDS = ["talk", "inspect", "travel", "use", "other"] as const;
export type HotspotKind = (typeof HOTSPOT_KINDS)[number];

const MAX_PRESENT = 12;
const MAX_HOTSPOTS = 8;
const MAX_OPTIONS = 4;
const MAX_GROUPS = 8;
const MAX_LABEL = 200;

const str = { type: "string" } as const;
const strList = { type: "array", items: str } as const;
/**
 * Personnage visé : un siège (J1…J8) tel que le CONTEXTE DU TOUR le donne,
 * vide en solo. L'énumération est FIXE (jamais les noms réels) : le schéma de
 * l'outil fait partie du préfixe mis en cache.
 */
const seat = {
  type: "string",
  description: "Siège du personnage (J1, J2…) ; vide en solo.",
} as const;

/**
 * Définition de l'outil. Strict : l'API garantit un objet conforme au schéma,
 * donc pas de champ manquant à deviner. Pas de `null` dans le schéma : les
 * champs facultatifs sont des listes vides ou des chaînes vides, ce qui garde
 * le schéma simple et le contrat lisible pour le modèle.
 */
export const SCENE_TOOL: Anthropic.Tool = {
  name: SCENE_TOOL_NAME,
  description:
    "Clôt CHAQUE tour, après la narration : où est la scène, qui est là, ce que le joueur peut faire, et les changements d'état. Invisible pour le joueur.",
  strict: true,
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    // Ordre voulu : le modèle remplit les propriétés dans l'ordre du schéma.
    // Si la sortie est coupée (plafond de tokens), ce sont alors le décor et
    // les éléments cliquables qui manquent — jamais les options ni le jet.
    required: ["choices", "pivot", "pivot_title", "roll", "patch", "location", "present", "hotspots"],
    properties: {
      choices: {
        type: "array",
        description:
          "Options de fin de tour. Solo : un seul groupe, character vide. Table : un groupe par personnage pouvant agir, character = son siège.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["character", "options"],
          properties: {
            character: seat,
            options: { ...strList, description: "2 ou 3 options, première personne, présent." },
          },
        },
      },
      pivot: {
        type: "array",
        description:
          "Choix décisif : presque toujours VIDE. Seulement quand la fiction amène un embranchement qui engage durablement la suite : alors 2 à 4 voies, toutes jouables et toutes intéressantes, et choices est vide.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "pitch", "action"],
          properties: {
            name: { type: "string", description: "Nom court de la voie (un compagnon, un camp, un chemin…)." },
            pitch: { type: "string", description: "Une ou deux phrases : ce qu'elle promet, ce qu'elle coûte." },
            action: { type: "string", description: "La réponse du joueur s'il la prend : première personne, présent." },
          },
        },
      },
      pivot_title: { type: "string", description: "L'enjeu du choix décisif en quelques mots ; vide sans choix décisif." },
      roll: {
        type: "array",
        description: "Jet demandé : zéro ou UN élément. Si présent, choices peut être vide.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["character", "reason", "difficulty", "stance", "bonuses", "skills"],
          properties: {
            character: seat,
            reason: str,
            difficulty: { type: "string", enum: [...DIFFICULTIES] },
            stance: { type: "string", enum: [...STANCES] },
            bonuses: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["source", "why"],
                properties: {
                  source: { type: "string", enum: [...ROLL_BONUS_SOURCES] },
                  why: str,
                },
              },
            },
            skills: strList,
          },
        },
      },
      patch: {
        type: "object",
        additionalProperties: false,
        required: [
          "souffle",
          "skills",
          "facts",
          "quests",
          "items",
          "inventions",
          "turn_mode",
          "turn_order",
          "scene_break",
        ],
        properties: {
          souffle: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["character", "delta"],
              properties: { character: seat, delta: { type: "integer" } },
            },
          },
          skills: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["character", "name", "tier", "note"],
              properties: {
                character: seat,
                name: str,
                tier: { type: "string", enum: [...SKILL_TIERS] },
                note: str,
              },
            },
          },
          facts: strList,
          quests: {
            type: "array",
            description: "Quêtes qui changent CE tour : nouvelle, étape franchie, réussie, échouée. Vide sinon.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "status", "objective", "step"],
              properties: {
                name: { type: "string", description: "Nom exact de la quête (codex, ou nom inventé stable)." },
                status: { type: "string", enum: [...QUEST_STATUSES] },
                objective: { type: "string", description: "Objectif courant, vide si la quête est close." },
                step: { type: "string", description: "Étape tout juste franchie, vide sinon." },
              },
            },
          },
          items: {
            type: "array",
            description: "Objets notables gagnés ou perdus par le joueur CE tour. Vide sinon.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "change", "note"],
              properties: {
                name: str,
                change: { type: "string", enum: [...ITEM_CHANGES] },
                note: { type: "string", description: "Ce qu'il a de particulier, en quelques mots ; vide sinon." },
              },
            },
          },
          inventions: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["axis", "content"],
              properties: { axis: str, content: str },
            },
          },
          turn_mode: { type: "string", enum: ["unchanged", "simultaneous", "sequential"] },
          turn_order: { type: "array", items: { type: "string" }, description: "Sièges (J1, J2…) dans l'ordre de jeu." },
          scene_break: { type: "boolean" },
        },
      },
      location: {
        type: "string",
        description: "Nom du lieu courant, exactement comme dans le codex ou le canon (ou nom inventé).",
      },
      present: { ...strList, description: "PNJ présents dans la scène, par leur nom exact du codex s'ils y figurent." },
      hotspots: {
        type: "array",
        description: "Éléments cliquables de la scène (PNJ, objets, sorties).",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["label", "kind", "target"],
          properties: {
            label: str,
            kind: { type: "string", enum: [...HOTSPOT_KINDS] },
            target: { type: "string", description: "Nom du PNJ, objet ou lieu visé ; vide sinon." },
          },
        },
      },
    },
  },
};

export interface Hotspot {
  label: string;
  kind: HotspotKind;
  target: string | null;
}

/** Une voie d'un choix décisif : une carte à l'écran. */
export interface PivotOption {
  name: string;
  pitch: string;
  /** Ce que le joueur « dit » en la prenant : envoyé comme son action. */
  action: string;
}

/** Choix décisif (style « choisis ton compagnon ») : rare, jamais forcé. */
export interface Pivot {
  title: string;
  options: PivotOption[];
}

export interface ChoiceGroup {
  /** null en solo : les options vont au seul joueur. */
  character: string | null;
  options: string[];
}

/** Scène normalisée : ce que le DO conserve et envoie au front. */
export interface Scene {
  location: string | null;
  present: string[];
  hotspots: Hotspot[];
  choices: ChoiceGroup[];
  pivot: Pivot | null;
  roll: { character: string | null; request: RollRequest } | null;
  patch: {
    souffle: Array<{ character: string | null; delta: number }>;
    skills: Array<{ character: string | null; name: string; tier: string; note: string }>;
    facts: string[];
    quests: QuestUpdate[];
    items: ItemUpdate[];
    inventions: Array<{ axis: string; content: string }>;
    turn_mode: { value: "simultaneous" | "sequential"; order: string[] } | null;
    scene_break: boolean;
  };
}

const text = (v: unknown, max = MAX_LABEL): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const nameOrNull = (v: unknown): string | null => text(v, 80) || null;

/**
 * Lit l'entrée de l'outil sans jamais lever : un champ manquant ou mal formé
 * devient sa valeur neutre. Le schéma strict rend ce cas rare, mais l'entrée
 * arrive en streaming et le serveur ne doit pas tomber sur un objet partiel.
 */
export function normalizeScene(input: unknown): Scene {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const patch = (raw.patch && typeof raw.patch === "object" ? raw.patch : {}) as Record<string, unknown>;

  const hotspots: Hotspot[] = [];
  for (const h of list(raw.hotspots)) {
    const o = (h ?? {}) as Record<string, unknown>;
    const label = text(o.label);
    if (!label) continue;
    const kind = HOTSPOT_KINDS.includes(o.kind as HotspotKind) ? (o.kind as HotspotKind) : "other";
    hotspots.push({ label, kind, target: nameOrNull(o.target) });
    if (hotspots.length >= MAX_HOTSPOTS) break;
  }

  const choices: ChoiceGroup[] = [];
  for (const g of list(raw.choices)) {
    const o = (g ?? {}) as Record<string, unknown>;
    const options = list(o.options).map((x) => text(x)).filter(Boolean).slice(0, MAX_OPTIONS);
    if (options.length === 0) continue;
    choices.push({ character: nameOrNull(o.character), options });
    if (choices.length >= MAX_GROUPS) break;
  }

  const pivot = normalizePivot(raw);

  const rawRoll = list(raw.roll)[0] as Record<string, unknown> | undefined;
  const roll = rawRoll
    ? {
        character: nameOrNull(rawRoll.character),
        request: normalizeRollRequest({
          reason: rawRoll.reason,
          difficulty: rawRoll.difficulty,
          stance: rawRoll.stance,
          bonuses: rawRoll.bonuses,
          skills: rawRoll.skills,
        }),
      }
    : null;

  const mode = patch.turn_mode;
  const turn_mode =
    mode === "simultaneous" || mode === "sequential"
      ? {
          value: mode as "simultaneous" | "sequential",
          order: list(patch.turn_order).map((n) => text(n, 80)).filter(Boolean),
        }
      : null;

  return {
    location: nameOrNull(raw.location),
    present: [...new Set(list(raw.present).map((p) => text(p, 80)).filter(Boolean))].slice(0, MAX_PRESENT),
    hotspots,
    // Un jet suspend le tour de celui qui lance : l'issue fera la suite, ses
    // options n'ont pas lieu d'être (le modèle en propose parfois quand même).
    // En solo, toutes ; à une table, seulement celles du lanceur.
    // Un choix décisif tient lieu d'options : les cartes, et rien à côté.
    // Un jet passe avant lui (le choix attendra que l'issue soit connue).
    choices: roll
      ? choices.filter((g) => roll.character && g.character && g.character !== roll.character)
      : pivot
        ? []
        : choices,
    pivot: roll ? null : pivot,
    roll,
    patch: {
      souffle: list(patch.souffle)
        .map((s) => (s ?? {}) as Record<string, unknown>)
        .filter((s) => Number.isInteger(s.delta) && s.delta !== 0)
        .map((s) => ({ character: nameOrNull(s.character), delta: s.delta as number })),
      skills: list(patch.skills)
        .map((s) => (s ?? {}) as Record<string, unknown>)
        .filter((s) => text(s.name))
        .map((s) => ({
          character: nameOrNull(s.character),
          name: text(s.name, 80),
          tier: text(s.tier, 40),
          note: text(s.note),
        })),
      facts: list(patch.facts).map((f) => text(f, 300)).filter(Boolean),
      quests: list(patch.quests)
        .map((q) => (q ?? {}) as Record<string, unknown>)
        .filter((q) => text(q.name, 120) && QUEST_STATUSES.includes(q.status as QuestStatus))
        .slice(0, 6)
        .map((q) => ({
          name: text(q.name, 120),
          status: q.status as QuestStatus,
          objective: text(q.objective, 300),
          step: text(q.step, 300),
        })),
      items: list(patch.items)
        .map((i) => (i ?? {}) as Record<string, unknown>)
        .filter((i) => text(i.name, 120) && ITEM_CHANGES.includes(i.change as ItemChange))
        .slice(0, 8)
        .map((i) => ({
          name: text(i.name, 120),
          change: i.change as ItemChange,
          note: text(i.note, 200),
        })),
      inventions: list(patch.inventions)
        .map((i) => (i ?? {}) as Record<string, unknown>)
        .filter((i) => text(i.content))
        .map((i) => ({ axis: text(i.axis, 40), content: text(i.content, 2000) })),
      turn_mode,
      scene_break: patch.scene_break === true,
    },
  };
}

const MAX_PIVOT_OPTIONS = 4;

/**
 * Les voies sont à plat dans `pivot`, l'enjeu dans `pivot_title`. Les scènes
 * de la première version, imbriquées (`pivot: [{ title, options }]`), se
 * lisent encore : elles restent dans l'historique des parties.
 */
function normalizePivot(raw: Record<string, unknown>): Pivot | null {
  const entries = list(raw.pivot);
  const first = (entries[0] ?? null) as Record<string, unknown> | null;
  const nested = first && typeof first === "object" && Array.isArray(first.options);
  const o = nested ? first! : { title: raw.pivot_title, options: entries };
  const options: PivotOption[] = [];
  for (const x of list(o.options)) {
    const v = (x ?? {}) as Record<string, unknown>;
    const name = text(v.name, 80);
    const action = text(v.action, 300);
    if (!name || !action) continue;
    options.push({ name, pitch: text(v.pitch, 400), action });
    if (options.length >= MAX_PIVOT_OPTIONS) break;
  }
  // Un choix à une seule voie n'en est pas un.
  if (options.length < 2) return null;
  return { title: text(o.title, 120) || "Un choix décisif", options };
}

/**
 * Le choix décisif rendu en options ordinaires : quand il tombe trop tôt après
 * le précédent, ou à une table (l'écran de table n'a pas de cartes). Le joueur
 * garde les mêmes voies, sans la mise en scène.
 */
export function demotePivot(scene: Scene): Scene {
  if (!scene.pivot) return scene;
  return {
    ...scene,
    choices: [{ character: null, options: scene.pivot.options.map((o) => o.action).slice(0, MAX_OPTIONS) }],
    pivot: null,
  };
}

/**
 * La scène, traduite dans les événements que le DO sait déjà appliquer. Même
 * ordre que lorsqu'ils arrivaient en balises : l'état d'abord, le jet en
 * dernier (c'est lui qui suspend le tour).
 */
export function sceneEvents(scene: Scene): GmTagEvent[] {
  const who = (c: string | null) => (c ? { character: c } : {});
  const events: GmTagEvent[] = [];
  for (const s of scene.patch.souffle) {
    events.push({ type: "souffle_delta", delta: s.delta, ...who(s.character) });
  }
  for (const s of scene.patch.skills) {
    events.push({
      type: "skill_update",
      name: s.name,
      tier: s.tier,
      ...(s.note ? { note: s.note } : {}),
      ...who(s.character),
    });
  }
  for (const f of scene.patch.facts) events.push({ type: "fact", text: f });
  for (const i of scene.patch.inventions) {
    events.push({ type: "invention", axis: i.axis, content: i.content });
  }
  if (scene.patch.turn_mode) {
    events.push({ type: "turn_mode", ...scene.patch.turn_mode });
  }
  if (scene.patch.scene_break) events.push({ type: "scene_break" });
  if (scene.roll) {
    events.push({ type: "roll_request", request: scene.roll.request, ...who(scene.roll.character) });
  }
  return events;
}

/**
 * Bloc d'options en texte, au format que l'ancien front sait lire (puces en
 * fin de narration, un bloc « Nom : » par personnage à une table). Vide quand
 * il n'y a rien à proposer — un jet suspendu, par exemple.
 */
export function renderChoices(choices: ChoiceGroup[]): string {
  if (choices.length === 0) return "";
  const named = choices.length > 1 || choices[0].character !== null;
  return choices
    .map((g) => {
      const lines = g.options.map((o) => `- ${o}`).join("\n");
      return named && g.character ? `${g.character} :\n${lines}` : lines;
    })
    .join("\n\n");
}

/** La scène propose-t-elle une suite au joueur (options ou jet) ? */
export function sceneIsOpen(scene: Scene): boolean {
  return (
    scene.roll !== null ||
    scene.pivot !== null ||
    scene.choices.some((g) => g.options.length >= 2)
  );
}

/**
 * Répare un JSON tronqué en fin de flux (plafond de tokens atteint) : ferme la
 * chaîne et les structures ouvertes, en reculant d'un élément tant que ça ne
 * suffit pas. Rend null si rien d'exploitable ne subsiste. Une scène à moitié
 * écrite vaut mieux qu'aucune : avec le schéma ordonné, ses options sont en
 * tête et presque toujours complètes.
 */
export function repairJson(partial: string): unknown | null {
  let candidate = partial.trim();
  for (let attempt = 0; attempt < 40 && candidate; attempt++) {
    try {
      return JSON.parse(closeJson(candidate));
    } catch {
      const cut = candidate.lastIndexOf(",");
      if (cut <= 0) return null;
      candidate = candidate.slice(0, cut);
    }
  }
  return null;
}

function closeJson(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = text;
  // Coupé juste après un antislash : on le retire, il n'échappe plus rien.
  if (inString) out = (escaped ? out.slice(0, -1) : out) + '"';
  out = out.replace(/[\s,:]+$/, "");
  return out + stack.reverse().join("");
}

/**
 * Le mode strict compile le schéma en grammaire, et l'API refuse une grammaire
 * jugée trop grosse (400 « compiled grammar is too large »). Le refus vaut
 * pour toutes les parties : on le retient pour la vie de l'isolat, et l'outil
 * repart sans strict — normalizeScene lit déjà une entrée imparfaite.
 */
let strictRejected = false;

export function sceneTool(): Anthropic.Tool {
  return strictRejected ? { ...SCENE_TOOL, strict: false } : SCENE_TOOL;
}

export function isGrammarRejection(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  const message = err instanceof Error ? err.message : String(err);
  return status === 400 && /grammar/i.test(message);
}

/** Rejoue l'appel sans strict si l'API a refusé la grammaire du schéma. */
export async function retryOnGrammar<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (strictRejected || !isGrammarRejection(err)) throw err;
    strictRejected = true;
    console.error("[scene] grammaire du schéma refusée, outil sans strict :", err);
    return call();
  }
}

/** Pour les tests. */
export function resetStrictRejection(): void {
  strictRejected = false;
}
