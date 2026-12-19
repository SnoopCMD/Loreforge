// Durable Object GameSession : un DO = une session de jeu (SPEC §2).
// Toute mutation d'état passe par lui ; D1 ne reçoit que les transitions
// de statut et le résumé final ; KV sert de cache chaud de l'état public.
//
// API interne (appelée uniquement par les routes worker, déjà authentifiées) :
//   POST /init    {sessionId, userId, bibleId, characterId, format, trame}
//   POST /trame   {trame}          → JSON {trame, setup_questions[]} (recentrées)
//   POST /setup   {answers[]}      → SSE (scène 1)
//   POST /turn    {player_input}   → SSE
//   POST /roll    {reason?}        → JSON RollResult (dés, dé retenu, issue)
//   GET  /state                    → JSON état public
//   POST /finish                   → JSON {summary_md, inventions}
//   POST /act/close                → JSON {act} (clôt l'acte courant, lot 7.1)
//   POST /act/narrate?index=N      → JSON {act} (récit pour le joueur, 7.3)
//   GET  /act/audio?index=N        → MP3 (récit lu, stocké en R2, 7.3)
//   GET  /ws                       → upgrade WebSocket (table partagée, 8.2)
//   POST /start                    → JSON {status} (l'hôte lance, lot 8.4)
//   POST /turn/resolve             → SSE (l'hôte force la résolution, 8.5)
//   POST /destroy                  → JSON {ok} (purge totale, session supprimée)

import { DurableObject } from "cloudflare:workers";
import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "../env";
import type { RichnessGap, RichnessScores } from "../richness/logic";
import {
  addFact,
  applySkillTiers,
  applySkillUpdate,
  applySouffleDelta,
  characterState,
  initialGameState,
  migrateGameState,
  mergeSkills,
  normalizeRollRequest,
  performRoll,
  sanitizeSkills,
  SOLO_STATE_KEY,
  SOUFFLE_MAX,
  stateKey,
  type CharacterState,
  type GameState,
  type RollRequest,
  type RollResult,
  type SkillEntry,
} from "./rules";
import { GmStreamParser, stripGmTags, type GmTagEvent } from "./tags";
import {
  buildFiche,
  buildLoreUserMessage,
  collectLoreSources,
  loreSignature,
  LORE_SYSTEM_PROMPT,
  normalizeKind,
  type LoreFiche,
} from "./lore";
import { retrieveCanonExcerpts } from "../rag/store";
import {
  buildCodexIndex,
  buildPlayerSheets,
  buildSceneSheets,
  resolveSceneRefs,
  toCodexEntry,
  type CodexEntry,
  type SceneRefs,
} from "./codex-context";
import {
  parseTalk,
  talkDisplayText,
  talkInstruction,
  talkMessage,
  type Talk,
} from "./talk";
import {
  applyJournalPatch,
  buildJournalContext,
  buildStartingItemsMessage,
  readJournal,
  recordScene,
  seedItems,
  type Journal,
  STARTING_ITEMS_PROMPT,
  STARTING_ITEMS_SCHEMA,
} from "./journal";
import { listEntries } from "../codex/db";
import { assembleMessages } from "./history";
import { loadSaga, previousEpisodeTail } from "./saga";
import {
  buildBookRecapMessage,
  buildDirectionContext,
  markDelivered,
  normalizeEvent,
  readDirection,
  buildPreviously,
  MAX_PENDING_EVENTS,
  PIVOT_COOLDOWN_TURNS,
  type Direction,
} from "./continuity";
import {
  demotePivot,
  normalizeScene,
  renderChoices,
  repairJson,
  SCENE_TOOL_NAME,
  retryOnGrammar,
  sceneTool,
  sceneEvents,
  type Scene,
} from "./scene";
import {
  actAudioKey,
  MAX_TTS_CHARS,
  synthesizeSpeech,
  ttsConfigured,
} from "../tts/cartesia";
import { loadMoodboardAnnex } from "../bibles/moodboard-context";
import { rewind } from "./rewind";
import {
  assignSeats,
  resolveSeat,
  seatLabel,
  seatScene,
  type SeatedCharacter,
  type SeatKey,
  type SeatMap,
} from "./seats";
import {
  ACT_SUMMARY_MESSAGE,
  buildActsBlock,
  buildNarratedFromSummary,
  buildSetupMessage,
  type Opening,
  buildTableTurnMessage,
  buildSystemPrompt,
  buildTurnContext,
  buildTurnMessage,
  capActSummary,
  gapQuestion,
  turnCharacters,
  NARRATED_ACT_MESSAGE,
  buildChapterMessage,
  buildChapterPlanMessage,
  CHAPTER_PLAN_SCHEMA,
  type BookEntry,
  RELANCE_MESSAGE,
  selectSetupGaps,
  SUMMARY_MESSAGE,
  turnEndsOpen,
  type ClosedActSummary,
  type SetupContext,
  type SubmittedAction,
} from "./prompt";
import { canonizeGapAnswers, type GapAnswer } from "../richness/suggest";
import {
  cleanTitle,
  MAX_CHAPTER_TOKENS,
  normalizePlan,
  tailOf,
  type ChapterRow,
} from "./book";
import {
  applyRollAudit,
  buildRollAuditMessage,
  needsRollAudit,
  ROLL_AUDIT_SCHEMA,
  ROLL_AUDIT_SYSTEM_PROMPT,
  sheetTraits,
} from "./roll-audit";
import {
  buildRelevanceMessage,
  MAX_SCORED_GAPS,
  parseRelevance,
  RELEVANCE_OUTPUT_SCHEMA,
  RELEVANCE_SYSTEM_PROMPT,
  selectRelevantGaps,
} from "./setup-relevance";

export const NARRATION_MODEL = "claude-sonnet-5";
// Effort de réflexion du MJ (R2.3). Mesuré en prod avant réglage : la sortie,
// réflexion comprise, faisait plus de la moitié du coût d'un tour. Toujours la
// même valeur sur tous les appels qui partagent le préfixe de la partie : un
// changement d'effort invalide le cache de l'historique.
// Sonnet 5.5 n'est pas retenu pour l'instant : le texte qu'il écrit avant un
// appel d'outil revient en blocs de réflexion, et c'est là qu'est le récit.
export const NARRATION_EFFORT = "low" as const;
const NARRATION_OUTPUT = { effort: NARRATION_EFFORT };
// Plafond de SORTIE, réflexion comprise : le modèle de narration réfléchit
// avant d'écrire (thinking adaptatif par défaut), puis narre, puis clôt par
// scene_update (~300-600 tokens). À 3 072, réflexion + récit + scène
// débordaient : la scène arrivait tronquée. On ne paie que ce qui est produit.
const MAX_NARRATION_TOKENS = 8192;
const MAX_PLAYER_INPUT_CHARS = 4000;
const MAX_ANSWERS = 10;
/** Fil rouge de session : une intention, pas un synopsis. */
export const MAX_TRAME_CHARS = 500;
// Fenêtre de contexte, en TOURS DE JEU. Attention au piège : le storage garde
// DEUX entrées par tour (la saisie du joueur, puis la narration du MJ). La
// fenêtre historique passait 40 à listTurns(), qui compte des entrées — elle
// valait donc 20 tours de jeu, pas 40. On l'exprime désormais dans l'unité que
// tout le reste du code manipule (act_turns, bornes de clôture), et les appels
// passent par CONTEXT_MESSAGES.
//
// Depuis le découpage en actes (lot 7.1), cette fenêtre ne glisse plus en
// pratique : la clôture forcée d'un acte intervient AVANT qu'on l'atteigne.
// Elle reste un plafond de sécurité.
const CONTEXT_TURNS = 40;
const CONTEXT_MESSAGES = CONTEXT_TURNS * 2;
// Bornes d'un acte, en tours de jeu (lot 7.2).
// Au-delà de ce seuil, une rupture de scène du MJ propose la clôture — on
// coupe sur une frontière narrative, pas au milieu d'une scène.
const ACT_SOFT_LIMIT = 20;
// Clôture FORCÉE, sans demander. Cette borne n'est pas un choix de rythme :
// elle existe pour ne jamais atteindre CONTEXT_TURNS (40). Au-delà, la fenêtre
// se met à glisser, le premier message change à chaque tour, le préfixe n'est
// plus identique et le cache d'historique décroche. 35 < 40, avec la marge
// qu'il faut pour qu'un tour en cours ne franchisse pas la limite.
const ACT_HARD_LIMIT = 35;
// Le résumé d'acte est court par construction (voir MAX_ACT_SUMMARY_CHARS).
const MAX_ACT_SUMMARY_TOKENS = 1024;
// Signe de vie pendant une clôture forcée, sous le timeout d'inactivité du
// client (20 s côté transport) : sans lui, le flux serait coupé en plein
// résumé et l'event de clôture n'arriverait jamais.
const ACT_CLOSING_HEARTBEAT_MS = 5000;
/**
 * Signe de vie tant que le modèle n'a pas dit son premier mot. Le client coupe
 * un flux muet au bout de 20 s (SSE_IDLE_TIMEOUT_MS, transport.js) : sans ça,
 * une bible volumineuse — prompt système long, cache froid — voyait sa scène 1
 * coupée AVANT d'avoir commencé, et le joueur n'obtenait qu'un « Génération
 * interrompue » sans erreur nulle part, parce qu'il n'y en avait aucune.
 */
const FIRST_TOKEN_HEARTBEAT_MS = 5000;
// Un verrou plus vieux que ça est réputé mort : le DO a pu être évincé en
// pleine génération, et une table gelée pour toujours est pire qu'un tour
// résolu deux fois. Large devant la durée d'une narration (quelques dizaines
// de secondes au pire).
const TURN_LOCK_TTL_MS = 3 * 60_000;
// Récit narré : une page de prose, plus généreux que la fiche de mémoire —
// il n'est ni relu à chaque tour ni facturé plus d'une fois.
const MAX_NARRATED_ACT_TOKENS = 1600;
// Prompt caching (coût) : le préfixe stable (system + historique) est mis en
// cache côté API ; TTL 1h car le rythme d'une partie dépasse souvent les 5 min
// entre deux tours. Relecture ≈ 0,1× le prix d'un token d'entrée.
const CACHE_CONTROL = { type: "ephemeral", ttl: "1h" } as const;
const LOG_TURNS = 20;
// Relance de fin de tour (§7) : court, sans retry (filet best-effort).
const MAX_RELANCE_TOKENS = 256;
// Fiche lore : 2-4 phrases, un appel court et non streamé.
// Haiku 5.5 en effort bas : tâche courte, et il réfléchit par défaut — le
// plafond laisse la place à cette réflexion.
export const LORE_MODEL = "claude-haiku-5-5";
const MAX_LORE_TOKENS = 1500;
// Tri des zones floues avant la mise en place : un verdict chiffré, pas de prose.
// Une fois par partie, et c'est elle qui décide des questions posées à
// l'auteur : Haiku en effort bas posait des lacunes hors sujet (prod, R3).
export const SETUP_RELEVANCE_MODEL = "claude-sonnet-5";
const SETUP_RELEVANCE_EFFORT = "medium" as const;
// Réflexion comprise (voir MAX_NARRATION_TOKENS) : à 1 500, la réponse JSON
// arrivait vide et le tri retombait sur les mots-clés.
const MAX_RELEVANCE_TOKENS = 4000;
// Vérification des bonus de dés juste avant le jet : deux verdicts, pas plus.
export const ROLL_AUDIT_MODEL = "claude-haiku-5-5";
const STARTING_ITEMS_MODEL = "claude-haiku-5-5";
const MAX_STARTING_ITEMS_TOKENS = 1500;
const MAX_ROLL_AUDIT_TOKENS = 1500;
/** Appels annexes sur Haiku : verdicts courts, pas de longue réflexion. */
const SIDE_EFFORT = "low" as const;
/** « Précédemment » d'une suite : ~1 500 mots, réflexion comprise. */
const MAX_RECAP_TOKENS = 8000;
/** Fraîcheur du codex en mémoire du DO. */
const CODEX_TTL_MS = 60_000;

/**
 * Fiche lore rédigée, gardée dans le stockage du DO. L'entrée porte la
 * signature des sources : elle est ignorée dès que la session en a dit plus
 * sur le terme.
 */
function loreStorageKey(term: string): string {
  return "lore:" + term.toLowerCase();
}

/** Ancien cache KV de l'état (retiré en R2.3) : ne sert plus qu'à la purge. */
export function sessionKvKey(sessionId: string): string {
  return `session:${sessionId}:state`;
}

export function loreKvPrefix(sessionId: string): string {
  return `lore:${sessionId}:`;
}


interface SessionMeta {
  sessionId: string;
  userId: string;
  bibleId: string;
  characterId: string | null;
  characterName: string | null;
  characterSheet: string | null;
  bibleTitle: string;
  toneProfile: string | null;
  /** Annexe des tableaux de références (§8), figée à l'init — le prompt
   * système doit rester identique à l'octet près pour le cache. */
  moodboardAnnex?: string;
  scores: RichnessScores | null;
  gaps: RichnessGap[];
  /** Retours d'auteur des sessions passées (contexte, SPEC §3) — plus récents d'abord. */
  authorFeedback: string[];
  format: string;
  trame: string | null;
  /** « Jouer ici » (R5) : la scène 1 s'ouvre sur ce lieu ou cette quête. */
  opening?: Opening | null;
  /**
   * "lobby" précède "setup" : les joueurs se retrouvent AVANT que la partie ne
   * démarre. Une session solo saute ce statut — son parcours ne change pas
   * d'un pas.
   */
  status: "lobby" | "setup" | "playing" | "finished";
  /** "solo" | "table" — pilote la politique de tour, l'UI et les permissions. */
  mode: string;
  /** Suite : la partie précédente et ce qu'elle a laissé, figé à l'init. */
  sequelOf?: string | null;
  previously?: string | null;
  /** Rang dans la saga : 1 pour une partie sans parent. */
  episode?: number;
}

interface StoredTurn {
  role: "user" | "assistant";
  /** Ce que le joueur a vu (narration + options rendues en puces). */
  text: string;
  /**
   * Tour MJ v2 : l'appel scene_update qui a clos ce tour. L'historique le
   * renvoie au modèle sous forme de vrai tool_use (suivi d'un tool_result),
   * sinon il cesserait d'appeler l'outil en imitant les tours précédents.
   */
  scene?: { id: string; input: unknown };
  /** Narration seule, sans les options ajoutées pour l'affichage. */
  model_text?: string;
  /** Tour adressé à des PNJ (conversation) : joueur et MJ portent l'étiquette. */
  talk?: Talk;
}

/**
 * Acte clos, tel que le DO le garde sous la main pour construire ses messages.
 * D1 (`session_acts`) en est la copie durable et requêtable ; ce doublon en
 * storage évite un aller-retour D1 à CHAQUE tour, sur le chemin le plus chaud
 * de l'application.
 */
type ClosedAct = ClosedActSummary;

/**
 * Qui agit sur ce tour. Le personnage compte autant que l'utilisateur : c'est
 * SON Souffle qui se dépense et SES compétences qui pèsent sur la poignée.
 */
interface Actor {
  userId: string | null;
  characterId: string | null;
}

/** Une action soumise, en attente de résolution. */
interface PendingAction {
  userId: string;
  characterId: string | null;
  text: string;
  at: number;
}

/** Régime de résolution en cours, fixé par le MJ via <turn_mode/>. */
interface TurnMode {
  value: "simultaneous" | "sequential";
  /** Noms de personnages, dans l'ordre de jeu (séquentiel uniquement). */
  order: string[];
  /**
   * Clés d'état dans l'ordre de jeu (multi M1). Fait foi quand elle est là ;
   * sans elle (régime fixé avant les sièges), on retombe sur les noms exacts.
   */
  keys?: string[];
}

/** Un personnage de la table, avec son siège et sa fiche. */
interface RosterEntry {
  characterId: string | null;
  name: string | null;
  /** Fiche du personnage (mode table uniquement, cf. roster()). */
  sheet?: string | null;
  /** Siège (J1…), à une table seulement. */
  seat?: SeatKey | null;
}

/**
 * Events gardés en mémoire pour rattraper un socket qui revient (multi M1).
 * Un tour fait quelques centaines d'events de narration : la fenêtre couvre
 * largement une coupure d'écran verrouillé. Au-delà, le client repart de
 * l'état complet.
 */
const EVENT_RING_MAX = 4000;

/**
 * Ce qu'un socket sait de lui-même. Sérialisé sur le socket (et non gardé en
 * mémoire) pour survivre à l'hibernation du Durable Object.
 */
interface SocketInfo {
  userId: string;
  role: string;
  characterId: string | null;
}

/** Entrée de cache d'une fiche lore : la fiche + l'empreinte de ses sources. */
interface LoreCacheEntry {
  signature: string;
  fiche: LoreFiche & { bible_id: string };
}

interface Invention {
  axis: string;
  content: string;
  turn: number;
}

interface InitPayload {
  sessionId: string;
  userId: string;
  bibleId: string;
  characterId: string | null;
  format: string;
  trame: string | null;
  mode?: string;
  opening?: Opening | null;
  /** Suite d'une partie : son id, le récapitulatif hérité, son rang. */
  sequelOf?: string | null;
  previously?: string | null;
  episode?: number;
  /** Quêtes ouvertes et objets que le personnage emporte dans la suite. */
  carryJournal?: Journal | null;
}

/** Curseur de rattrapage « époque:numéro », ou null s'il est absent ou illisible. */
function parseCursor(value: string | null): { epoch: string; seq: number } | null {
  const m = /^([0-9a-f]{1,16}):(\d{1,12})$/i.exec(value ?? "");
  return m ? { epoch: m[1], seq: Number(m[2]) } : null;
}

/** Corps JSON facultatif : `null` plutôt qu'une exception s'il est absent. */
async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/**
 * Ce qu'on peut dire au joueur d'une génération ratée : le statut HTTP rendu
 * par le fournisseur et son message, borné. Ni la clé ni le prompt n'y
 * figurent — un message d'erreur Anthropic ne porte que le motif du refus.
 */
function failureReason(err: unknown): { status: number | null; reason: string } {
  const status = (err as { status?: unknown })?.status;
  return {
    status: typeof status === "number" ? status : null,
    reason: (err instanceof Error ? err.message : String(err)).slice(0, 200),
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function turnKey(index: number): string {
  return `turn:${String(index).padStart(6, "0")}`;
}

/** Contexte de tri des zones floues : ce que la session a déjà de concret. */
function setupContext(meta: SessionMeta): SetupContext {
  return {
    trame: meta.trame,
    characterName: meta.characterName,
    characterSheet: meta.characterSheet,
  };
}

/**
 * Normalise un fil rouge reçu du client : null s'il est absent ou vide,
 * `undefined` si le type est invalide (l'appelant répond alors 400).
 */
export function normalizeTrame(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, MAX_TRAME_CHARS);
}

export class GameSession extends DurableObject<Env> {
  /** Cache mémoire du canon (relu depuis D1 à chaque réveil du DO). */
  private canonCache: string | null = null;
  /** Codex de l'univers (R2.2), relu depuis D1 au premier besoin, comme le canon. */
  private codexCache: CodexEntry[] | null = null;
  private codexLoadedAt = 0;

  /**
   * Synthèses vocales d'acte en cours, par index. Le DO traite une requête à
   * la fois mais l'appel Cartesia est un long await : deux clics rapprochés
   * s'y entrelaceraient et paieraient deux fois la même voix.
   */
  private audioInFlight = new Map<number, Promise<ArrayBuffer | null>>();

  /** Composition de la table, mémoïsée entre deux requêtes du même DO. */
  private rosterCache: RosterEntry[] | null = null;

  /**
   * Fil d'events de la table (multi M1). Chaque diffusion reçoit un numéro ;
   * un socket qui revient donne le dernier qu'il a vu et reçoit la suite. Le
   * fil vit en mémoire : s'il est perdu (DO évincé, hibernation), l'époque
   * change et le client repart de l'état complet — jamais d'un fil troué.
   */
  private readonly epoch = crypto.randomUUID().slice(0, 8);
  private seq = 0;
  private ring: Array<{ seq: number; payload: string }> = [];
  /**
   * Premier event du tour en cours de narration, null hors narration. Un
   * socket qui arrive en plein tour reçoit l'état (d'avant le tour) puis ce
   * tour depuis ce point : il voit la narration en cours, pas une page figée.
   */
  private turnStartSeq: number | null = null;

  /**
   * Clôture d'acte en cours, s'il y en a une. Le DO ne sérialise PAS deux
   * requêtes qui s'attendent sur un long fetch : la clôture forcée de fin de
   * tour et un clic sur « Clore l'acte » s'entrelaceraient, paieraient deux
   * résumés, et le second INSERT violerait l'unicité (session_id, act_index).
   */
  private closeInFlight: Promise<Response> | null = null;

  /** Récits d'acte en cours, par index — deux onglets ouverts, un seul appel. */
  private narrateInFlight = new Map<number, Promise<Response>>();
  /** Chapitres en cours d'écriture : un seul flux par chapitre. */
  private chapterInFlight = new Set<number>();

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    try {
      if (request.method === "POST" && path === "/init") {
        return await this.init((await request.json()) as InitPayload);
      }
      if (request.method === "GET" && path === "/state") {
        return await this.stateResponse();
      }
      if (request.method === "POST" && path === "/destroy") {
        // Suppression de session : le DO se vide entièrement (un DO sans
        // storage n'occupe plus rien ; son id ne sera jamais réémis).
        await this.ctx.storage.deleteAll();
        this.canonCache = null;
        return json({ ok: true });
      }

      const meta = await this.ctx.storage.get<SessionMeta>("meta");
      if (!meta) return json({ error: "session_not_initialized" }, 409);

      // Qui agit, et avec quel personnage. Posé par le Worker après
      // vérification du cookie ET de l'appartenance ; jamais lu depuis le
      // corps de la requête.
      const actor: Actor = {
        userId: request.headers.get("x-lf-user-id"),
        characterId: request.headers.get("x-lf-character-id") || null,
      };

      // Administration (retour en arrière) : routes internes, que seul le
      // Worker atteint, derrière le jeton d'administration.
      if (request.method === "GET" && path === "/admin/turns") {
        return await this.adminTurns();
      }
      if (request.method === "POST" && path === "/admin/rewind") {
        return await this.adminRewind(meta, await readJson(request));
      }
      if (request.method === "GET" && path === "/previously") {
        return json({ previously: meta.previously ?? null, episode: meta.episode ?? 1 });
      }
      if (request.method === "GET" && path === "/sequel-source") {
        return await this.sequelSource(meta);
      }
      if (request.method === "POST" && path === "/direction") {
        return await this.setDirection(meta, await readJson(request));
      }
      if (request.method === "GET" && path === "/lore") {
        return await this.lore(meta, new URL(request.url));
      }
      if (request.method === "POST" && path === "/trame") {
        return await this.setTrame(meta, await request.json());
      }
      if (request.method === "POST" && path === "/setup") {
        return await this.setup(meta, await request.json(), actor);
      }
      if (request.method === "POST" && path === "/turn") {
        return await this.turn(meta, await request.json(), actor);
      }
      if (request.method === "POST" && path === "/roll") {
        // Un jet demandé par le MJ n'a rien à transmettre : le corps est
        // facultatif, et une requête sans corps ne doit pas rendre un 500.
        return await this.roll(meta, await readJson(request), actor);
      }
      if (request.method === "POST" && path === "/finish") {
        return await this.finish(meta);
      }
      if (request.method === "POST" && path === "/act/close") {
        return await this.closeAct(meta);
      }
      if (request.method === "POST" && path === "/act/narrate") {
        return await this.narrateAct(meta, new URL(request.url));
      }
      if (request.method === "GET" && path === "/book") {
        return await this.book(meta);
      }
      if (request.method === "GET" && path === "/book/transcript") {
        return await this.bookTranscript(new URL(request.url));
      }
      if (request.method === "POST" && path === "/book/cut") {
        return await this.cutChapter(meta, await readJson(request));
      }
      if (request.method === "PUT" && path === "/book/cuts") {
        return await this.recutChapters(meta, await readJson(request));
      }
      if (request.method === "PATCH" && path === "/book/chapter") {
        return await this.editChapter(meta, new URL(request.url), await readJson(request));
      }
      if (request.method === "POST" && path === "/book/write") {
        return await this.writeChapter(meta, new URL(request.url));
      }
      if (request.method === "POST" && path === "/book/propose") {
        return await this.proposeChapters(meta);
      }
      if (request.method === "GET" && path === "/act/audio") {
        return await this.actAudio(meta, new URL(request.url));
      }
      if (request.method === "GET" && path === "/ws") {
        return await this.acceptSocket(meta, request);
      }
      if (request.method === "POST" && path === "/start") {
        return await this.start(meta);
      }
      if (request.method === "POST" && path === "/seat") {
        return await this.seat(meta, await readJson(request));
      }
      if (request.method === "POST" && path === "/turn/resolve") {
        return await this.forceResolve(meta);
      }
      return json({ error: "not_found" }, 404);
    } catch (err) {
      console.error(`[game-session] ${path} :`, err);
      return json({ error: "internal_error" }, 500);
    }
  }

  // ── Initialisation ────────────────────────────────────────────────────

  private async init(payload: InitPayload): Promise<Response> {
    const existing = await this.ctx.storage.get<SessionMeta>("meta");
    if (existing) {
      const questions =
        (await this.ctx.storage.get<string[]>("setup_questions")) ?? [];
      return json({ setup_questions: questions });
    }

    const bible = await this.env.DB.prepare(
      `SELECT title, canon_md, tone_profile FROM bibles WHERE id = ?`,
    )
      .bind(payload.bibleId)
      .first<{
        title: string;
        canon_md: string | null;
        tone_profile: string | null;
      }>();
    if (!bible?.canon_md) return json({ error: "bible_not_ready" }, 400);

    const richness = await this.env.DB.prepare(
      `SELECT cosmology, characters, plots, tone, geography, gaps_json
       FROM richness_scores WHERE bible_id = ?`,
    )
      .bind(payload.bibleId)
      .first<RichnessScores & { gaps_json: string }>();
    const scores: RichnessScores | null = richness
      ? {
          cosmology: richness.cosmology,
          characters: richness.characters,
          plots: richness.plots,
          tone: richness.tone,
          geography: richness.geography,
        }
      : null;
    const gaps: RichnessGap[] = richness
      ? (JSON.parse(richness.gaps_json) as RichnessGap[])
      : [];

    // Retours d'auteur des sessions terminées de cette bible : contexte pour
    // le MJ (les 3 plus récents), relus au prompt (SPEC §3).
    const feedbackRows = await this.env.DB.prepare(
      `SELECT author_feedback FROM game_sessions
       WHERE bible_id = ? AND author_feedback IS NOT NULL AND author_feedback != ''
       ORDER BY finished_at DESC LIMIT 3`,
    )
      .bind(payload.bibleId)
      .all<{ author_feedback: string }>();
    const authorFeedback = feedbackRows.results.map((r) => r.author_feedback);

    let characterName: string | null = null;
    let characterSheet: string | null = null;
    let characterSkills: SkillEntry[] = [];
    if (payload.characterId) {
      const character = await this.env.DB.prepare(
        `SELECT name, sheet_json, skills_json FROM characters WHERE id = ?`,
      )
        .bind(payload.characterId)
        .first<{ name: string; sheet_json: string; skills_json: string | null }>();
      if (!character) return json({ error: "character_not_found" }, 400);
      characterName = character.name;
      characterSheet = character.sheet_json;
      // Arbre de compétences persistant : les acquis des sessions passées
      // repartent avec le personnage (le MJ ne les « redécouvre » jamais).
      try {
        characterSkills = sanitizeSkills(
          JSON.parse(character.skills_json ?? "[]"),
        );
      } catch {
        characterSkills = [];
      }
    }

    // Zones floues déjà traitées : une réponse d'une session passée en attente
    // de validation (pending) ou déjà canonisée (accepted) ne redéclenche pas
    // la même question. Une réponse rejetée, elle, rouvre la question.
    const settledRows = await this.env.DB.prepare(
      `SELECT source_comment FROM canon_proposals
       WHERE bible_id = ? AND source = 'gap'
         AND status IN ('pending', 'accepted') AND source_comment IS NOT NULL`,
    )
      .bind(payload.bibleId)
      .all<{ source_comment: string }>();
    const settledGaps = new Set(
      settledRows.results.map((r) => r.source_comment),
    );
    const openGaps = gaps.filter((g) => !settledGaps.has(g.description));

    const meta: SessionMeta = {
      sessionId: payload.sessionId,
      userId: payload.userId,
      bibleId: payload.bibleId,
      characterId: payload.characterId,
      characterName,
      characterSheet,
      bibleTitle: bible.title,
      toneProfile: bible.tone_profile,
      moodboardAnnex: await loadMoodboardAnnex(this.env.DB, payload.bibleId),
      scores,
      gaps,
      authorFeedback,
      format: payload.format,
      trame: payload.trame,
      opening: payload.opening ?? null,
      // Une table naît en lobby ; le solo démarre directement sa mise en place.
      status: payload.mode === "table" ? "lobby" : "setup",
      mode: payload.mode === "table" ? "table" : "solo",
      ...(payload.sequelOf
        ? {
            sequelOf: payload.sequelOf,
            previously: payload.previously ?? null,
            episode: Math.max(2, Math.floor(payload.episode ?? 2)),
          }
        : {}),
    };
    const state = initialGameState(payload.characterId);
    // Arbre de compétences persistant : les acquis repartent avec LE
    // personnage, pas avec la session.
    characterState(state, payload.characterId).skills = characterSkills;

    // Un lobby ne doit RIEN coûter : tant que l'hôte n'a pas lancé, aucun
    // appel au modèle n'est fait. Le tri des zones floues attend /start —
    // sinon on paierait la mise en place de parties qui ne commenceront
    // jamais, et on la paierait avant même que les joueurs soient arrivés.
    const setupGaps =
      meta.status === "lobby" ? [] : await this.pickSetupGaps(meta, openGaps);
    const questions = setupGaps.map(gapQuestion);

    this.canonCache = bible.canon_md;
    await this.ctx.storage.put({
      meta,
      state,
      setup_questions: questions,
      setup_gaps: setupGaps,
      // Réserve de lacunes ouvertes : le fil rouge posé à la mise en place
      // rejoue la sélection dessus, sans repasser par D1.
      open_gaps: openGaps,
      inventions: [] as Invention[],
      turn_count_stored: 0,
      // Bornes d'acte (lot 7.1) : la session naît sur l'acte 0, dont la
      // fenêtre part du tout premier tour stocké.
      act_index: 0,
      act_start_index: 0,
      closed_acts: [] as ClosedAct[],
      // Une suite repart avec ses quêtes ouvertes et son sac : l'inventaire
      // n'est pas retiré de la fiche une seconde fois.
      ...(payload.carryJournal ? { journal: payload.carryJournal } : {}),
    });

    return json({ setup_questions: questions });
  }

  // ── Lancement de la partie (lot 8.4) ──────────────────────────────────

  /**
   * L'hôte lance (ou relance) la table. Trois cas, un seul geste :
   * - depuis le lobby : c'est ICI que le tri des zones floues a lieu, donc le
   *   premier appel au modèle de toute la session ;
   * - depuis une partie en cours : rien à calculer, on rassemble simplement
   *   la table autour de l'écran de jeu ;
   * - une fois terminée : il n'y a plus rien à lancer.
   */
  private async start(meta: SessionMeta): Promise<Response> {
    // Les fiches ont pu être choisies depuis le dernier tour joué.
    this.forgetRoster();
    if (meta.status === "finished") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }

    if (meta.status === "lobby") {
      const openGaps =
        (await this.ctx.storage.get<RichnessGap[]>("open_gaps")) ?? [];
      const setupGaps = await this.pickSetupGaps(meta, openGaps);
      const questions = setupGaps.map(gapQuestion);
      meta.status = "setup";
      await this.ctx.storage.put({
        meta,
        setup_gaps: setupGaps,
        setup_questions: questions,
      });
      await this.env.DB.prepare(
        `UPDATE game_sessions SET status = 'setup' WHERE id = ?`,
      )
        .bind(meta.sessionId)
        .run();
      this.broadcast("session_started", {
        status: meta.status,
        setup_questions: questions,
      });
      return json({ status: meta.status, setup_questions: questions });
    }

    // Reprise : la table se rassemble, rien ne change côté serveur.
    this.broadcast("session_started", { status: meta.status });
    const questions =
      (await this.ctx.storage.get<string[]>("setup_questions")) ?? [];
    return json({ status: meta.status, setup_questions: questions });
  }

  // ── Prise de place (lot 8.6) ──────────────────────────────────────────

  /**
   * Un joueur vient de choisir son personnage. Le Worker a déjà écrit la ligne
   * de membre ; le moteur, lui, l'ignorait jusqu'ici — une table naît dans son
   * lobby, AVANT que quiconque soit assis, et le prompt partait donc avec
   * « pas de fiche de personnage » pendant que les joueurs venaient d'écrire
   * les leurs.
   */
  private async seat(meta: SessionMeta, body: unknown): Promise<Response> {
    const { userId, characterId } = (body ?? {}) as {
      userId?: unknown;
      characterId?: unknown;
    };
    if (typeof userId !== "string" || typeof characterId !== "string") {
      return json({ error: "invalid_seat" }, 400);
    }

    // La composition de la table vient de changer.
    this.forgetRoster();

    const character = await this.env.DB.prepare(
      `SELECT name, sheet_json, skills_json FROM characters WHERE id = ?`,
    )
      .bind(characterId)
      .first<{ name: string; sheet_json: string; skills_json: string | null }>();
    if (!character) return json({ error: "character_not_found" }, 404);

    const state = await this.loadState(meta);
    // Amorçage à la PREMIÈRE assise seulement — testé AVANT characterState(),
    // qui créerait l'entrée au passage. Ensuite, l'état de la session en cours
    // fait foi : le recharger effacerait ce qui vient d'être gagné.
    const premiere = !state.characters?.[stateKey(characterId)];
    const cs = characterState(state, characterId);
    if (premiere) {
      try {
        cs.skills = sanitizeSkills(JSON.parse(character.skills_json ?? "[]"));
      } catch {
        cs.skills = [];
      }
    }

    // En SOLO uniquement, la fiche du prompt système suit le changement :
    // changer de personnage avant la scène 1 doit s'y refléter, sinon le MJ
    // narre pour celui qu'on vient d'abandonner. À une table, les fiches
    // voyagent dans [CONTEXTE DU TOUR] — le prompt système, lui, est en cache
    // ephemeral et doit rester identique à l'octet près.
    if ((meta.mode ?? "solo") !== "table") {
      meta.characterId = characterId;
      meta.characterName = character.name;
      meta.characterSheet = character.sheet_json;
    }

    await this.ctx.storage.put({ meta, state });
    this.broadcast("member_seated", {
      user_id: userId,
      character_id: characterId,
      character_name: character.name,
    });

    return json({ ok: true });
  }

  // ── Fil rouge → questions recentrées ──────────────────────────────────

  /**
   * Le joueur pose (ou retire) son fil rouge avant la scène 1 : la mise en
   * place rejoue sa sélection de zones floues à la lumière de cette intention,
   * pour ne poser que des questions qui concernent la partie qui commence.
   */
  private async setTrame(meta: SessionMeta, body: unknown): Promise<Response> {
    if (meta.status !== "setup") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }
    const trame = normalizeTrame((body as { trame?: unknown }).trame);
    if (trame === undefined) return json({ error: "invalid_trame" }, 400);

    meta.trame = trame;
    const openGaps =
      (await this.ctx.storage.get<RichnessGap[]>("open_gaps")) ??
      (await this.ctx.storage.get<RichnessGap[]>("setup_gaps")) ??
      [];
    const setupGaps = await this.pickSetupGaps(meta, openGaps);
    const questions = setupGaps.map(gapQuestion);

    await this.ctx.storage.put({
      meta,
      setup_gaps: setupGaps,
      setup_questions: questions,
    });
    await this.env.DB.prepare(`UPDATE game_sessions SET trame = ? WHERE id = ?`)
      .bind(trame, meta.sessionId)
      .run();
    // Le cache chaud porte la trame : sans ce resync, /state la servirait
    // encore vide après un refresh.

    return json({ trame, setup_questions: questions });
  }

  // ── Mise en place → scène 1 ───────────────────────────────────────────

  private async setup(
    meta: SessionMeta,
    body: unknown,
    actor: Actor = { userId: null, characterId: null },
  ): Promise<Response> {
    if (meta.status !== "setup") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }
    const answers = (body as { answers?: unknown }).answers;
    if (
      !Array.isArray(answers) ||
      answers.length > MAX_ANSWERS ||
      answers.some(
        (a) => typeof a !== "string" || a.length > MAX_PLAYER_INPUT_CHARS,
      )
    ) {
      return json({ error: "invalid_answers" }, 400);
    }

    // Le fil rouge, lui, est déjà posé : POST /trame l'a écrit et a recentré
    // les questions ci-dessous. Ici on ne traite que les réponses.
    const questions =
      (await this.ctx.storage.get<string[]>("setup_questions")) ?? [];
    const state = await this.loadState(meta);

    // Les réponses deviennent des faits établis de la session (en mémoire :
    // elles ne sont persistées qu'au succès de la scène 1, voir becomePlaying).
    questions.forEach((q, i) => {
      const answer = (answers[i] as string | undefined)?.trim();
      if (answer) state.facts.push(`${q} → ${answer}`);
    });

    // Chaque réponse est aussi reliée à sa zone floue d'origine : au /finish,
    // elle deviendra une proposition de canon (source 'gap') à valider —
    // acceptée, la lacune sort de gaps_json et la question ne revient plus.
    const setupGaps =
      (await this.ctx.storage.get<RichnessGap[]>("setup_gaps")) ?? [];
    const gapAnswers: GapAnswer[] = [];
    setupGaps.forEach((gap, i) => {
      const answer = (answers[i] as string | undefined)?.trim();
      if (answer) {
        gapAnswers.push({
          axis: gap.axis,
          description: gap.description,
          answer,
        });
      }
    });
    await this.ctx.storage.put("gap_answers", gapAnswers);

    // À une table, la scène 1 part en arrière-plan (réponse 202) : le verrou
    // empêche qu'un second envoi de l'hôte en lance une seconde.
    if ((meta.mode ?? "solo") === "table") {
      if (await this.lockHeld()) {
        return json({ error: "turn_locked", lock_age_ms: await this.lockAgeMs() }, 409);
      }
      await this.ctx.storage.put("turn_lock", Date.now());
    }

    // Le passage en 'playing' n'est commité qu'à la fin de la génération : une
    // scène 1 interrompue laisse la session en 'setup', donc rejouable via
    // POST /setup (le dernier état validé reste l'avant-setup, §résilience).
    const stored = buildSetupMessage(questions, answers, meta.opening, Boolean(meta.previously));
    try {
      const res = await this.generate(
        meta,
        state,
        { stored, sent: await this.withTurnContext(meta, state, stored) },
        null,
        { becomePlaying: true, actor },
      );
      // Refus avant toute narration (clé absente…) : le verrou ne doit pas
      // rester posé. pump() le lève lui-même dans tous les autres cas.
      if (!res.ok) await this.releaseLock();
      return res;
    } catch (err) {
      await this.releaseLock();
      throw err;
    }
  }

  // ── Tour de jeu ───────────────────────────────────────────────────────

  private async turn(
    meta: SessionMeta,
    body: unknown,
    actor: Actor = { userId: null, characterId: null },
  ): Promise<Response> {
    if (meta.status !== "playing") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }
    const input = (body as { player_input?: unknown }).player_input;
    if (typeof input !== "string" || input.length > MAX_PLAYER_INPUT_CHARS) {
      return json({ error: "invalid_player_input" }, 400);
    }
    // Conversation avec des PNJ : solo seulement pour l'instant (R3).
    const parsedTalk = parseTalk((body as { talk?: unknown }).talk);
    if (parsedTalk === "invalid") return json({ error: "invalid_talk" }, 400);
    const talk = (meta.mode ?? "solo") === "table" ? null : parsedTalk;

    const sansFiche = this.seated(meta, actor);
    if (sansFiche) return sansFiche;

    // Le jet en attente est CELUI DU JOUEUR qui agit : à une table, un autre
    // peut avoir le sien en suspens sans bloquer qui que ce soit.
    const { state, me } = await this.actorState(meta, actor);
    // La suite d'un jet déjà lancé : le MJ raconte CE jet, avant d'en
    // demander un autre. Exiger d'abord le nouveau jet bouclait (le /roll
    // refuse tant que l'ancien n'est pas raconté).
    const continuation = input.trim() === "" && Boolean(me.last_roll);
    if (me.pending_roll && !continuation) {
      const request = normalizeRollRequest(me.pending_roll);
      return json(
        { error: "roll_required", request, reason: request.reason },
        409,
      );
    }

    // Une saisie vide n'est valide que pour le tour de continuation post-jet,
    // où le MJ reprend la narration là où il l'avait suspendue.
    // Aborder ou quitter une conversation n'a pas besoin de texte non plus.
    if (input.trim() === "" && !me.last_roll && (!talk || talk.phase === "say")) {
      return json({ error: "invalid_player_input" }, 400);
    }

    // ── Solo : résolution immédiate, aucun détour ────────────────────────
    //
    // Le verrou et la file existent pour une table. En solo ils doivent être
    // un no-op OBSERVABLE : pas un aller-retour de storage de plus, pas une
    // milliseconde de latence ajoutée. C'est le parcours quotidien, celui
    // qu'on régresserait sans le voir.
    if ((meta.mode ?? "solo") !== "table") {
      return this.resolveNow(meta, state, [
        {
          userId: actor.userId ?? "",
          characterId: actor.characterId,
          text: talk ? talkMessage(talk, input) : input,
          at: 0,
        },
      ], actor, talk);
    }

    const mode = await this.turnMode();

    // ── Séquentiel : un seul joueur a la main ────────────────────────────
    //
    // Une action hors tour est REFUSÉE, jamais mise en file : la jouer plus
    // tard la sortirait de son contexte, et le joueur croirait l'avoir perdue.
    if (mode.value === "sequential") {
      // La suite d'un jet n'est pas un tour : le MJ a demandé ce jet, il en
      // doit le résultat, et la main ne bouge pas. La refuser (« pas ton
      // tour ») laissait le jet en suspens et bloquait son lanceur.
      if (continuation) {
        await this.ctx.storage.put("turn_order_hold", true);
        return this.submitAndMaybeResolve(meta, actor, input, { resolveNow: true });
      }
      const attendu = await this.expectedPlayer(meta, mode);
      if (attendu && attendu.key !== stateKey(actor.characterId)) {
        return json(
          {
            error: "not_your_turn",
            awaiting: attendu.name,
            awaiting_id: attendu.key,
            order: mode.order,
          },
          409,
        );
      }
      return this.submitAndMaybeResolve(meta, actor, input, { resolveNow: true });
    }

    // ── Simultané : on attend que tout le monde ait soumis ───────────────
    //
    // …sauf la CONTINUATION d'un jet. Le MJ doit la suite de CE jet, et les
    // autres joueurs n'ont rien à soumettre pour l'obtenir : mise en file, elle
    // attendait un tour que personne ne devait jouer — et le joueur qui venait
    // de lancer ses dés n'obtenait jamais son résultat raconté.
    return this.submitAndMaybeResolve(meta, actor, input, {
      resolveNow: continuation,
    });
  }

  /**
   * Enregistre l'action et décide si le tour part maintenant.
   *
   * Le verrou est explicite et persisté : on ne se repose PAS sur le modèle
   * mono-requête du Durable Object. turn() est un long await sur le streaming
   * Anthropic — pendant ce temps la porte reste ouverte et deux requêtes
   * s'entrelacent. Sans verrou, deux joueurs qui postent en même temps
   * produiraient deux générations concurrentes.
   */
  private async submitAndMaybeResolve(
    meta: SessionMeta,
    actor: Actor,
    input: string,
    opts: { resolveNow: boolean },
  ): Promise<Response> {
    const pending =
      (await this.ctx.storage.get<PendingAction[]>("pending_actions")) ?? [];
    // Une nouvelle action du même joueur remplace la précédente : tant que le
    // tour n'est pas parti, il a le droit de changer d'avis.
    const actions = pending.filter((a) => a.userId !== actor.userId);
    actions.push({
      userId: actor.userId ?? "",
      characterId: actor.characterId,
      text: input,
      at: Date.now(),
    });
    await this.ctx.storage.put("pending_actions", actions);

    if (await this.lockHeld()) {
      // Une narration est en cours : l'action attend le tour suivant. Elle
      // n'est jamais perdue, et c'est tout ce qu'on promet au joueur.
      this.broadcast("turn_waiting", {
        submitted: actions.map((a) => stateKey(a.characterId)),
        queued: true,
      });
      // L'âge du verrou est le seul moyen de distinguer « ça arrive » d'une
      // narration morte en vol (DO évincé) : sans lui, les deux donnent le
      // même 202 muet, et le joueur ne peut rien en faire.
      return json(
        {
          status: "queued",
          submitted: actions.length,
          reason: "narration_en_cours",
          lock_age_ms: await this.lockAgeMs(),
        },
        202,
      );
    }

    const manquants = opts.resolveNow ? [] : await this.stillAwaited(meta, actions);
    if (manquants.length > 0) {
      this.broadcast("turn_waiting", {
        submitted: actions.map((a) => stateKey(a.characterId)),
        queued: false,
        awaiting: manquants.map((m) => m.name),
      });
      // On attend, et on attend VRAIMENT : le tour ne part que lorsque tout
      // le monde a soumis, ou quand l'hôte le décide. Un délai qui résolvait
      // tout seul faisait narrer sans les réponses de joueurs encore en train
      // d'écrire — c'est la table qui mène le rythme, pas un chronomètre.
      return json(
        {
          status: "waiting",
          submitted: actions.length,
          reason: "il_manque_des_joueurs",
          awaiting: manquants.map((m) => m.name),
        },
        202,
      );
    }

    return this.resolveTurn(meta, actor);
  }

  /**
   * Tous les joueurs attendus ont-ils soumis ?
   *
   * La présence WebSocket fait foi : un joueur déconnecté ne doit pas geler la
   * table. Mais tant qu'AUCUN socket n'est ouvert, on n'a aucune information
   * de présence — on retombe alors sur la liste des membres, sinon la première
   * action résoudrait le tour toute seule et les autres n'agiraient jamais.
   * Le délai et le forçage de l'hôte restent là pour débloquer.
   */
  private async everyoneSubmitted(
    meta: SessionMeta,
    actions: PendingAction[],
  ): Promise<boolean> {
    return (await this.stillAwaited(meta, actions)).length === 0;
  }

  /**
   * Qui n'a pas encore soumis, nommé. Le tour ne partant plus sur un délai,
   * « on attend » doit pouvoir se lire : sans le nom de qui l'on attend, un
   * 202 est indiscernable d'une panne — c'est ce qui rendait les blocages de
   * la table introuvables.
   */
  private async stillAwaited(
    meta: SessionMeta,
    actions: PendingAction[],
  ): Promise<Array<{ user_id: string; name: string }>> {
    // La présence WebSocket fait foi ; sans aucun socket ouvert, on retombe
    // sur la liste des membres.
    const presents = new Set(this.presence().map((p) => p.user_id));
    const { results } = await this.env.DB.prepare(
      `SELECT sm.user_id, ch.name AS character_name, u.display_name, u.email
       FROM session_members sm
       JOIN users u ON u.id = sm.user_id
       LEFT JOIN characters ch ON ch.id = sm.character_id
       WHERE sm.session_id = ?`,
    )
      .bind(meta.sessionId)
      .all<{
        user_id: string;
        character_name: string | null;
        display_name: string | null;
        email: string;
      }>();

    const soumis = new Set(actions.map((a) => a.userId));
    return results
      .filter((r) => (presents.size === 0 || presents.has(r.user_id)))
      .filter((r) => !soumis.has(r.user_id))
      .map((r) => ({
        user_id: r.user_id,
        name:
          r.character_name ?? r.display_name ?? r.email.split("@")[0] ?? "Joueur",
      }));
  }

  /** Depuis combien de temps une narration tient le verrou, s'il est tenu. */
  private async lockAgeMs(): Promise<number | null> {
    const posed = await this.ctx.storage.get<number>("turn_lock");
    return posed ? Date.now() - posed : null;
  }

  /**
   * Prochain joueur attendu en séquentiel.
   *
   * L'index avance à chaque tour résolu : sans ça, l'ordre donné par le MJ ne
   * tournerait jamais et seul le premier nommé pourrait agir — le combat
   * resterait bloqué sur lui, puisque le prompt demande explicitement au MJ de
   * ne pas réémettre la balise à chaque tour.
   *
   * Un nom qui ne correspond à personne à la table est sauté : un ordre mal
   * orthographié ne doit pas geler la partie.
   */
  private async expectedPlayer(
    meta: SessionMeta,
    mode: TurnMode,
  ): Promise<{ key: string; name: string } | null> {
    const seated = await this.seatedRoster(meta);
    // L'ordre se lit en clés d'état ; un régime fixé avant les sièges n'a que
    // des noms, rattachés seulement s'ils sont exacts.
    const keys =
      mode.keys ??
      mode.order
        .map((nom) => resolveSeat(nom, seated))
        .filter((k): k is string => k !== null);
    if (keys.length === 0) return null;
    const start = (await this.ctx.storage.get<number>("turn_order_index")) ?? 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[(start + i) % keys.length];
      const found = seated.find((r) => r.key === key);
      if (found) return { key, name: found.name ?? "Joueur" };
    }
    return null;
  }

  /** Passe la main au suivant dans l'ordre, et le dit à la table. */
  private async advanceTurnOrder(meta: SessionMeta): Promise<void> {
    const mode = await this.turnMode();
    const length = mode.keys?.length ?? mode.order.length;
    if (mode.value !== "sequential" || length === 0) return;
    const index = (await this.ctx.storage.get<number>("turn_order_index")) ?? 0;
    await this.ctx.storage.put("turn_order_index", (index + 1) % length);
    const suivant = await this.expectedPlayer(meta, mode);
    if (suivant) {
      this.broadcast("awaiting_player", { name: suivant.name, character_id: suivant.key });
    }
  }

  /** L'hôte force la résolution sans attendre les retardataires. */
  private async forceResolve(meta: SessionMeta): Promise<Response> {
    if (meta.status !== "playing") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }
    const actions =
      (await this.ctx.storage.get<PendingAction[]>("pending_actions")) ?? [];
    if (actions.length === 0) return json({ error: "no_pending_action" }, 409);
    if (await this.lockHeld()) {
      return json(
        { error: "turn_locked", lock_age_ms: await this.lockAgeMs() },
        409,
      );
    }
    return this.resolveTurn(meta, { userId: null, characterId: null });
  }

  /**
   * Résout le tour : prend les actions en attente, pose le verrou, génère UNE
   * narration. Le verrou est levé par pump(), au succès comme à l'échec.
   */
  private async resolveTurn(meta: SessionMeta, actor: Actor): Promise<Response> {
    const actions =
      (await this.ctx.storage.get<PendingAction[]>("pending_actions")) ?? [];
    if (actions.length === 0) return json({ error: "no_pending_action" }, 409);

    // Les actions en cours de résolution sont gardées à part : si la
    // narration échoue ou meurt en vol, elles reviennent en attente au lieu
    // d'être perdues (le joueur n'a plus de flux à qui redemander son texte).
    await this.ctx.storage.put({
      turn_lock: Date.now(),
      pending_actions: [],
      resolving_actions: actions,
    });
    await this.ctx.storage.deleteAlarm();
    this.broadcast("turn_locked", {
      characters: actions.map((a) => stateKey(a.characterId)),
    });

    // Entre la pose du verrou et pump() — qui seul sait le lever — il y a des
    // lectures D1 et une clé d'API qui peut manquer. Toute sortie par ce
    // chemin doit rendre le verrou, sinon la table est gelée.
    try {
      const state = await this.loadState(meta);
      const res = await this.resolveNow(meta, state, actions, actor);
      if (!res.ok) await this.restoreActions();
      return res;
    } catch (err) {
      await this.restoreActions();
      throw err;
    }
  }

  /**
   * Assemble les actions en un seul message et lance la génération. Chemin
   * commun au solo (une action, aucun verrou) et à la table.
   */
  private async resolveNow(
    meta: SessionMeta,
    state: GameState,
    actions: PendingAction[],
    actor: Actor,
    talk: Talk | null = null,
  ): Promise<Response> {
    const roster = await this.roster(meta);
    const nomDe = (characterId: string | null): string | null =>
      roster.find((r) => stateKey(r.characterId) === stateKey(characterId))
        ?.name ?? null;
    // Devant l'action, le MJ lit le siège ET le nom (« [J2] Mira ») : c'est
    // le siège qu'il rendra dans scene_update.
    const etiquette = (characterId: string | null): string | null => {
      const r = roster.find((x) => stateKey(x.characterId) === stateKey(characterId));
      return r?.name ? seatLabel(r.seat, r.name) : null;
    };

    const submitted: SubmittedAction[] = [];
    const consumed: RollResult[] = [];
    for (const action of actions) {
      const cs = characterState(state, action.characterId ?? meta.characterId);
      const roll = cs.last_roll;
      if (roll) {
        cs.last_roll = null;
        consumed.push(roll);
      }
      submitted.push({
        // À une table, l'action est TOUJOURS nommée — y compris seule, en
        // tour par tour : sans nom, le MJ ne sait pas qui frappe. En solo il
        // n'y a personne à distinguer, et le message reste celui d'avant le
        // multi à l'octet près.
        characterName:
          (meta.mode ?? "solo") === "table" ? etiquette(action.characterId) : null,
        text: action.text.trim(),
        rollLine: roll ? buildTurnMessage("", roll) : null,
      });
    }

    const stored = buildTableTurnMessage(submitted);
    if (stored === "") {
      await this.releaseLock();
      return json({ error: "invalid_player_input" }, 400);
    }

    return this.generate(
      meta,
      state,
      {
        stored,
        sent: await this.withTurnContext(
          meta,
          state,
          stored,
          talk ? talkInstruction(talk) : undefined,
        ),
      },
      consumed[0] ?? null,
      {
        actor,
        talk,
        actingCharacters: actions.map((a) => ({
          key: stateKey(a.characterId ?? meta.characterId),
          name: nomDe(a.characterId),
        })),
      },
    );
  }

  /**
   * Fiche d'un personnage de la table. À une table, l'audit d'un jet doit
   * lire la fiche de celui qui lance — pas celle de l'hôte, qui est la fiche
   * de la session.
   */
  private async sheetOf(
    meta: SessionMeta,
    characterId: string | null,
  ): Promise<string | null | undefined> {
    if ((meta.mode ?? "solo") !== "table" || !characterId) return meta.characterSheet;
    const r = (await this.roster(meta)).find((x) => x.characterId === characterId);
    return r?.sheet ?? meta.characterSheet;
  }

  /** Lève le verrou de tour. Idempotent : appelé sur tous les chemins de fin. */
  private async releaseLock(): Promise<void> {
    await this.ctx.storage.delete(["turn_lock", "resolving_actions"]);
  }

  /**
   * Tour raté (génération en échec, DO évincé en vol) : les actions qu'il
   * résolvait reviennent en attente, devant celles arrivées entre-temps. Un
   * joueur qui a réécrit son action depuis garde sa nouvelle version. Le
   * verrou tombe dans le même geste.
   */
  private async restoreActions(): Promise<PendingAction[]> {
    const resolving =
      (await this.ctx.storage.get<PendingAction[]>("resolving_actions")) ?? [];
    const pending =
      (await this.ctx.storage.get<PendingAction[]>("pending_actions")) ?? [];
    const restored = [
      ...resolving.filter((a) => !pending.some((p) => p.userId === a.userId)),
      ...pending,
    ];
    await this.ctx.storage.put("pending_actions", restored);
    await this.releaseLock();
    return restored;
  }

  /**
   * Une narration est-elle réellement en cours ? Un verrou périmé est purgé et
   * ne compte pas : sinon une génération interrompue (DO évincé, erreur avant
   * pump) gèlerait la table définitivement, sans aucun recours.
   */
  private async lockHeld(): Promise<boolean> {
    const posed = await this.ctx.storage.get<number>("turn_lock");
    if (!posed) return false;
    if (Date.now() - posed < TURN_LOCK_TTL_MS) return true;
    console.error("[game-session] verrou de tour périmé, purgé");
    await this.restoreActions();
    return false;
  }

  /**
   * Alarme du Durable Object.
   *
   * Elle résolvait le tour sans attendre les retardataires, 90 s après la
   * première action. Retiré : le MJ narrait sans les réponses de joueurs qui
   * étaient encore en train d'écrire. Une table attend ses joueurs ; l'hôte
   * garde « Résoudre sans attendre » quand quelqu'un ne revient pas.
   *
   * Le handler reste en place, inerte : des sessions déployées avant ce
   * changement peuvent avoir une alarme encore armée.
   */
  async alarm(): Promise<void> {
    return;
  }

  /** Régime de tour courant ; simultané tant que le MJ n'a rien dit. */
  private async turnMode(): Promise<TurnMode> {
    return (
      (await this.ctx.storage.get<TurnMode>("turn_mode")) ?? {
        value: "simultaneous",
        order: [],
      }
    );
  }

  // ── Jet de d6 serveur ─────────────────────────────────────────────────

  private async roll(
    meta: SessionMeta,
    body: unknown,
    actor: Actor = { userId: null, characterId: null },
  ): Promise<Response> {
    if (meta.status !== "playing") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }
    const sansFiche = this.seated(meta, actor);
    if (sansFiche) return sansFiche;

    const { state, me, key } = await this.actorState(meta, actor);
    if (me.last_roll) {
      // Anti-triche : pas de relance tant que le résultat n'est pas joué.
      return json({ error: "roll_already_pending", roll: me.last_roll }, 409);
    }

    // Les conditions du jet viennent du MJ (état serveur) : le client ne peut
    // pas se choisir une difficulté ni un avantage. Sa `reason` ne sert que
    // pour un jet libre, hors demande du MJ.
    const bodyReason = (body as { reason?: unknown } | null)?.reason;
    const request: RollRequest = me.pending_roll
      ? normalizeRollRequest(me.pending_roll)
      : normalizeRollRequest(
          typeof bodyReason === "string" ? bodyReason : null,
        );

    // Deux passes avant les dés : le palier des compétences engagées (calcul
    // pur, la liste des acquis fait foi), puis la vérification des bonus de
    // fiche que le MJ aurait oubliés.
    // La poignée se calcule sur SA fiche et SES compétences.
    // Un jet demandé depuis ce correctif a déjà sa poignée : on lance tel quel,
    // sinon l'audit pourrait encore ajouter un dé que la carte n'annonçait pas.
    const ready = Boolean(me.pending_roll && me.pending_roll_final);
    const final = ready
      ? request
      : await this.auditedRoll(
          meta,
          applySkillTiers(request, me.skills),
          await this.sheetOf(meta, actor.characterId),
        );
    const result = performRoll(final);
    me.last_roll = result;
    me.pending_roll = null;
    me.pending_roll_final = false;

    await this.ctx.storage.put("state", state);
    // Un jet se regarde à plusieurs : le lanceur reçoit le résultat dans sa
    // réponse, la table le voit tomber en direct — avec le personnage
    // concerné, pour que chaque client ne mette à jour que la bonne fiche.
    this.broadcast(
      "roll",
      { ...result, character_id: key },
      { excludeUser: actor.userId },
    );
    return json(result);
  }

  /**
   * Garde-fou : le barème du prompt s'applique de façon intermittente. Si un
   * bonus de fiche manque alors qu'il pourrait être dû, un appel court tranche
   * avant que les dés ne tombent. Il ne peut qu'AJOUTER des dés ; en cas
   * d'échec, on lance la poignée telle que le MJ l'a demandée.
   */
  private async auditedRoll(
    meta: SessionMeta,
    request: RollRequest,
    /** Fiche de CELUI qui lance ; celle de la session par défaut (solo). */
    sheet: string | null | undefined = meta.characterSheet,
  ): Promise<RollRequest> {
    const traits = sheetTraits(sheet ?? null);
    if (!needsRollAudit(request, traits)) return request;

    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await client.messages.create(
        {
          model: ROLL_AUDIT_MODEL,
          max_tokens: MAX_ROLL_AUDIT_TOKENS,
          system: ROLL_AUDIT_SYSTEM_PROMPT,
          output_config: {
            effort: SIDE_EFFORT,
            format: { type: "json_schema", schema: ROLL_AUDIT_SCHEMA },
          },
          messages: [
            {
              role: "user",
              content: buildRollAuditMessage({
                reason: request.reason,
                skills: request.skills,
                traits,
              }),
            },
          ],
        },
        { maxRetries: 0 },
      );
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      return applyRollAudit(request, JSON.parse(text), traits);
    } catch (err) {
      console.error(`[game-session] audit du jet ${meta.sessionId} :`, err);
      return request;
    }
  }

  // ── État public ───────────────────────────────────────────────────────

  private async stateResponse(): Promise<Response> {
    const meta = await this.ctx.storage.get<SessionMeta>("meta");
    if (!meta) return json({ error: "session_not_initialized" }, 409);
    const state = await this.loadState(meta);
    // Une partie reprise d'avant le menu de jeu retrouve son sac dès l'écran.
    if (meta.status === "playing") await this.ensureStartingItems(meta, state);
    return json(await this.publicState(meta, state));
  }

  /**
   * Inventaire de départ : les objets que la fiche donne au personnage, tirés
   * une seule fois par partie (appel court). Le MJ les reçoit ensuite dans le
   * contexte de chaque tour, et le menu les montre.
   */
  private startingItems: Promise<void> | null = null;
  private ensureStartingItems(meta: SessionMeta, state: GameState): Promise<void> {
    this.startingItems ??= this.seedStartingItems(meta, state).finally(() => {
      this.startingItems = null;
    });
    return this.startingItems;
  }
  private async seedStartingItems(meta: SessionMeta, state: GameState): Promise<void> {
    const journal = readJournal(await this.ctx.storage.get("journal"));
    if (journal.seeded) return;
    const sheet = meta.characterSheet?.trim();
    if (!sheet || !this.env.ANTHROPIC_API_KEY) {
      await this.ctx.storage.put("journal", { ...journal, seeded: true });
      return;
    }
    let seeded: Journal = { ...journal, seeded: true };
    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await client.messages.create(
        {
          model: STARTING_ITEMS_MODEL,
          max_tokens: MAX_STARTING_ITEMS_TOKENS,
          system: STARTING_ITEMS_PROMPT,
          output_config: {
            effort: SIDE_EFFORT,
            format: { type: "json_schema", schema: STARTING_ITEMS_SCHEMA },
          },
          messages: [{ role: "user", content: buildStartingItemsMessage(sheet, state.facts) }],
        },
        { maxRetries: 0 },
      );
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      seeded = seedItems(journal, JSON.parse(text), await this.ensureCodex(meta.bibleId));
      console.log(`[game-session] inventaire de départ ${meta.sessionId} :`, seeded.items.length);
    } catch (err) {
      // Pas de nouvel essai à chaque chargement : le MJ ajoutera ce qui manque.
      console.error(`[game-session] inventaire de départ ${meta.sessionId} :`, err);
    }
    // Relu : un tour a pu écrire le journal pendant l'appel.
    const fresh = readJournal(await this.ctx.storage.get("journal"));
    await this.ctx.storage.put("journal", {
      ...fresh,
      items: [...seeded.items.filter((i) => i.source === "sheet" && !fresh.items.some((f) => f.name === i.name)), ...fresh.items],
      seeded: true,
    });
  }

  private async publicState(
    meta: SessionMeta,
    state: GameState,
  ): Promise<Record<string, unknown>> {
    // Le journal affiché n'est PAS borné à l'acte : le joueur qui recharge en
    // début d'acte doit garder la continuité de ce qu'il vient de vivre. Seul
    // le contexte envoyé au modèle est borné (listTurns).
    const log = await this.listAllTurns(undefined, LOG_TURNS);
    const actIndex = (await this.ctx.storage.get<number>("act_index")) ?? 0;
    const actStart = await this.actStartIndex();
    const stored =
      (await this.ctx.storage.get<number>("turn_count_stored")) ?? 0;
    const actTurns = Math.max(0, Math.floor((stored - actStart) / 2));
    const principal = characterState(state, meta.characterId);
    return {
      session_id: meta.sessionId,
      status: meta.status,
      mode: meta.mode ?? "solo",
      // Le front en a besoin dès le lobby, pour proposer les personnages de
      // cet univers sans un aller-retour de plus.
      bible_id: meta.bibleId,
      format: meta.format,
      trame: await this.liveTrame(meta),
      // Ajouts de l'auteur en cours de partie (événements, fil rouge revu).
      direction: this.publicDirection(meta, readDirection(await this.ctx.storage.get("direction"))),
      sequel_of: meta.sequelOf ?? null,
      episode: meta.episode ?? 1,
      character: meta.characterName
        ? { name: meta.characterName, sheet: safeParse(meta.characterSheet) }
        : null,
      // Champs historiques : ceux du personnage de la session. En solo c'est
      // le seul, et le front d'aujourd'hui ne voit aucune différence. Le mode
      // table lira `characters`, qui porte toute la vérité.
      souffle: principal.souffle,
      souffle_max: SOUFFLE_MAX,
      facts: state.facts,
      skills: principal.skills ?? [],
      pending_roll: principal.pending_roll
        ? normalizeRollRequest(principal.pending_roll)
        : null,
      last_roll: principal.last_roll,
      character_id: stateKey(meta.characterId),
      // Sièges de la table (multi M1) : clé d'état → J1…, pour qu'un client
      // retrouve le groupe d'options et le personnage visé sans deviner.
      seats: (await this.ctx.storage.get<SeatMap>("seats")) ?? {},
      // Curseur du fil d'events : un client qui a lu cet état ouvre son socket
      // avec `since` et ne reçoit que ce qui suit.
      cursor: { epoch: this.epoch, seq: this.seq },
      // Une narration est en cours : un client qui recharge le dit au lieu
      // d'offrir la saisie (la suite arrive par le socket).
      resolving: await this.lockHeld(),
      characters: Object.fromEntries(
        Object.entries(state.characters ?? {}).map(([key, cs]) => [
          key,
          {
            souffle: cs.souffle,
            skills: cs.skills ?? [],
            pending_roll: cs.pending_roll
              ? normalizeRollRequest(cs.pending_roll)
              : null,
            last_roll: cs.last_roll,
          },
        ]),
      ),
      // Lieu et PNJ de la dernière scène, reliés au codex (R2.2, pour R3).
      scene_refs: (await this.ctx.storage.get<SceneRefs>("scene_refs")) ?? null,
      scene: (await this.ctx.storage.get("last_scene")) ?? null,
      // Menu de jeu (R4) : lieux, rencontres, quêtes, inventaire.
      journal: readJournal(await this.ctx.storage.get("journal")),
      turn_count: state.turn_count,
      // Actions déjà soumises pour le tour en cours. Un rechargement en plein
      // tour simultané doit retrouver qui est prêt — et l'hôte son forçage.
      submitted: (
        (await this.ctx.storage.get<PendingAction[]>("pending_actions")) ?? []
      ).map((a) => stateKey(a.characterId)),
      // Acte courant : son numéro et les tours déjà joués dedans. Le front s'en
      // sert pour situer la partie et proposer la clôture au bon moment.
      act_index: actIndex,
      act_turns: actTurns,
      acts_closed: (await this.closedActs()).length,
      // Le front propose « Clore l'acte » dès le seuil souple, sans attendre
      // une rupture de scène : au rechargement, l'event est déjà passé.
      act_close_suggested: actTurns >= ACT_SOFT_LIMIT,
      log: log.map((t) => ({
        role: t.role === "assistant" ? "gm" : "player",
        // Côté joueur, la ligne technique du jet est retirée : le client
        // affiche le jet via son propre bloc dédié. Un tour de continuation
        // post-jet devient donc une entrée vide, ignorée à l'affichage.
        text:
          t.role === "assistant"
            ? stripGmTags(t.text).trim()
            : t.text.startsWith("== MISE EN PLACE ==")
              ? "" // consigne interne de la scène 1, pas une action du joueur
              : t.talk
                ? talkDisplayText(t.talk, t.text.replace(/^\[Jet [^\]]*\]\s*/, ""))
                : t.text.replace(/^\[Jet [^\]]*\]\s*/, ""),
        // Conversation : l'écran de scène range ces tours à part (R3).
        ...(t.talk ? { talk: t.talk } : {}),
        // Le récit seul, sans les options en puces ajoutées pour l'ancien
        // front : l'écran de scène les affiche en boutons (R3).
        ...(t.role === "assistant" && t.model_text !== undefined
          ? { narration: stripGmTags(t.model_text).trim() }
          : {}),
      })),
    };
  }

  // ── Fin de session ────────────────────────────────────────────────────

  private async finish(meta: SessionMeta): Promise<Response> {
    if (meta.status !== "playing") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }
    if (!this.env.ANTHROPIC_API_KEY) {
      return json({ error: "narrator_not_configured" }, 503);
    }

    const state = await this.loadState(meta);
    // Le résumé profite du contexte serveur (faits, compétences) mais pas des
    // extraits RAG (inutiles pour synthétiser ce qui s'est joué).
    const messages = await this.buildMessages(
      (await this.turnContext(meta, state)) + "\n\n" + SUMMARY_MESSAGE,
    );
    const system = await this.systemBlocks(meta);

    const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
    let summaryMd: string;
    try {
      const response = await retryOnGrammar(async () => client.messages.create({
        model: NARRATION_MODEL,
        output_config: NARRATION_OUTPUT,
        max_tokens: MAX_NARRATION_TOKENS,
        system,
        // Même préfixe que la narration (l'historique contient des tool_use),
        // mais ici on veut du texte, jamais une scène.
        tools: [sceneTool()],
        tool_choice: { type: "none" },
        messages,
      }));
      this.logUsage("résumé", meta.sessionId, response.usage);
      summaryMd = response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("")
        .trim();
      if (!summaryMd) throw new Error("empty_summary");
    } catch (err) {
      console.error(`[game-session] résumé échoué ${meta.sessionId} :`, err);
      // La session reste 'playing' : /finish est rejouable.
      return json({ error: "summary_failed" }, 502);
    }

    meta.status = "finished";
    await this.ctx.storage.put("meta", meta);
    await this.env.DB.prepare(
      `UPDATE game_sessions
       SET status = 'finished', summary_md = ?, finished_at = ?
       WHERE id = ?`,
    )
      .bind(summaryMd, Date.now(), meta.sessionId)
      .run();

    // Arbre de compétences : les acquis de la session rejoignent LEUR
    // personnage (fusion sans régression). À une table, chacun repart avec les
    // siens — c'est bien pour ça que l'état est indexé par personnage.
    for (const [key, cs] of Object.entries(state.characters ?? {})) {
      if (key === SOLO_STATE_KEY || (cs.skills ?? []).length === 0) continue;
      const row = await this.env.DB.prepare(
        `SELECT skills_json FROM characters WHERE id = ?`,
      )
        .bind(key)
        .first<{ skills_json: string | null }>();
      if (!row) continue;
      let saved: SkillEntry[] = [];
      try {
        saved = sanitizeSkills(JSON.parse(row.skills_json ?? "[]"));
      } catch {
        saved = [];
      }
      await this.env.DB.prepare(
        `UPDATE characters SET skills_json = ? WHERE id = ?`,
      )
        .bind(JSON.stringify(mergeSkills(saved, cs.skills ?? [])), key)
        .run();
    }

    // Boucle canon (M5) : chaque invention devient une proposition en attente,
    // tranchée ensuite via POST /api/bibles/:id/proposals/:pid.
    const inventions =
      (await this.ctx.storage.get<Invention[]>("inventions")) ?? [];
    const now = Date.now();
    const proposals = inventions
      .filter((inv) => inv.content.trim() !== "")
      .map((inv) => ({
        id: crypto.randomUUID(),
        session_id: meta.sessionId,
        bible_id: meta.bibleId,
        content_md: inv.content,
        axis: inv.axis,
        status: "pending",
        source: "auto",
        source_comment: null as string | null,
        created_at: now,
      }));

    // Réponses aux zones floues de la mise en place : reformulées façon bible
    // (un seul appel, repli sur la réponse brute), puis proposées à validation
    // comme les inventions. source_comment garde la description de la lacune —
    // c'est la clé qui, à l'acceptation, la retire de gaps_json.
    const gapAnswers =
      (await this.ctx.storage.get<GapAnswer[]>("gap_answers")) ?? [];
    if (gapAnswers.length > 0) {
      const drafts = await canonizeGapAnswers(
        this.env.ANTHROPIC_API_KEY!,
        await this.ensureCanon(meta.bibleId),
        gapAnswers,
      );
      drafts.forEach((draft, i) => {
        proposals.push({
          id: crypto.randomUUID(),
          session_id: meta.sessionId,
          bible_id: meta.bibleId,
          content_md: draft.content_md,
          axis: draft.axis,
          status: "pending",
          source: "gap",
          source_comment: gapAnswers[i].description,
          created_at: now,
        });
      });
    }

    if (proposals.length > 0) {
      const stmt = this.env.DB.prepare(
        `INSERT INTO canon_proposals
           (id, session_id, bible_id, content_md, axis, status, source, source_comment, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      );
      await this.env.DB.batch(
        proposals.map((p) =>
          stmt.bind(
            p.id,
            p.session_id,
            p.bible_id,
            p.content_md,
            p.axis,
            p.source,
            p.source_comment,
            p.created_at,
          ),
        ),
      );
    }
    return json({ summary_md: summaryMd, inventions, proposals });
  }

  // ── Actes (lot 7.1) ───────────────────────────────────────────────────

  /**
   * Clôt l'acte courant : son résumé rejoint D1 et le storage du DO, puis la
   * fenêtre de contexte repart du tour suivant. Les tours de l'acte ne sont
   * PAS purgés — le résumé narré (lot 7.3) est bien meilleur quand il peut
   * relire les tours d'origine.
   *
   * Idempotent : rappelée sur un acte où rien n'a été joué, la clôture ne
   * crée pas d'acte vide et renvoie le dernier acte clos.
   */
  private async closeAct(
    meta: SessionMeta,
    reason: "manual" | "forced" = "manual",
  ): Promise<Response> {
    // Une clôture déjà en vol fait foi : on rend SA réponse plutôt que d'en
    // lancer une seconde. Response n'étant lisible qu'une fois, on la clone.
    const pending = this.closeInFlight;
    if (pending) return (await pending).clone();

    const job = this.runCloseAct(meta, reason);
    this.closeInFlight = job;
    try {
      return (await job).clone();
    } finally {
      this.closeInFlight = null;
    }
  }

  private async runCloseAct(
    meta: SessionMeta,
    reason: "manual" | "forced",
  ): Promise<Response> {
    if (meta.status !== "playing") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }

    const actIndex = (await this.ctx.storage.get<number>("act_index")) ?? 0;
    const turnStart = await this.actStartIndex();
    const turnEnd =
      (await this.ctx.storage.get<number>("turn_count_stored")) ?? 0;

    if (turnEnd <= turnStart) {
      const acts = await this.closedActs();
      const last = acts.at(-1);
      if (!last) return json({ error: "empty_act" }, 409);
      return json({ act: last, closed: false });
    }

    const state = await this.loadState(meta);
    const summary = await this.summarizeAct(meta, state);
    // Échec de génération : l'acte reste ouvert et la clôture est rejouable.
    // On ne borne JAMAIS la fenêtre sur un résumé vide — ce serait effacer le
    // passé de la session sans rien mettre à la place.
    if (!summary) return json({ error: "act_summary_failed" }, 502);

    const act: ClosedAct = {
      act_index: actIndex,
      title: summary.title,
      // Plafond dur : c'est le seul texte que la session paie éternellement.
      context_summary_md: capActSummary(summary.context_summary_md),
    };
    const closed = [...(await this.closedActs()), act];

    await this.env.DB.prepare(
      `INSERT INTO session_acts
         (id, session_id, act_index, title, context_summary_md,
          turn_start, turn_end, closed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        meta.sessionId,
        actIndex,
        act.title,
        act.context_summary_md,
        turnStart,
        turnEnd,
        Date.now(),
      )
      .run();

    // La fenêtre repart d'ici : listTurns() ne remontera plus au-delà, et le
    // bloc des résumés devient la nouvelle ancre de cache de l'acte suivant.
    await this.ctx.storage.put({
      act_index: actIndex + 1,
      act_start_index: turnEnd,
      closed_acts: closed,
    });

    // L'état de jeu n'est PAS touché : Souffle, compétences et faits établis
    // traversent la clôture. Un acte borne la mémoire narrative, pas la partie.
    console.log(
      `[game-session] acte ${actIndex} clos (${reason}) ${meta.sessionId} : tours ${turnStart}-${turnEnd}`,
    );
    // Clôture manuelle : la table l'apprend par le socket. En clôture forcée,
    // pump() diffuse déjà l'event sur le flux du tour — d'où l'exclusion.
    if (reason === "manual") this.broadcast("act_closed", { act, forced: false });
    return json({ act, closed: true, reason });
  }

  /**
   * Résumé de CONTEXTE d'un acte : la fiche de mémoire que le modèle relira à
   * chaque tour des actes suivants. Même mécanique que finish() — l'historique
   * courant plus un message de consigne — mais avec son propre prompt, tourné
   * vers la densité et non vers la belle synthèse de fin de partie.
   *
   * buildMessages() sert de base à dessein : le préfixe est déjà en cache
   * (c'est celui du tour qu'on vient de jouer), la clôture ne coûte donc
   * presque rien en entrée.
   */
  private async summarizeAct(
    meta: SessionMeta,
    state: GameState,
  ): Promise<{ title: string | null; context_summary_md: string } | null> {
    if (!this.env.ANTHROPIC_API_KEY) return null;

    const messages = await this.buildMessages(
      (await this.turnContext(meta, state)) + "\n\n" + ACT_SUMMARY_MESSAGE,
    );
    const system = await this.systemBlocks(meta);

    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await retryOnGrammar(async () => client.messages.create({
        model: NARRATION_MODEL,
        output_config: NARRATION_OUTPUT,
        max_tokens: MAX_ACT_SUMMARY_TOKENS,
        system,
        tools: [sceneTool()],
        tool_choice: { type: "none" },
        messages,
      }));
      this.logUsage("clôture d'acte", meta.sessionId, response.usage);
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
      if (!text) return null;
      return parseActSummary(text);
    } catch (err) {
      console.error(`[game-session] résumé d'acte ${meta.sessionId} :`, err);
      return null;
    }
  }

  /**
   * Faut-il clore l'acte courant, et de quelle façon ? Trois déclencheurs, par
   * priorité décroissante : la main du joueur (traitée en amont, par la
   * route), une rupture de scène passé le seuil souple, puis la borne dure.
   */
  private async actVerdict(sceneBreak: boolean): Promise<{
    turns: number;
    force: boolean;
    suggest: boolean;
  }> {
    const start = await this.actStartIndex();
    const stored =
      (await this.ctx.storage.get<number>("turn_count_stored")) ?? 0;
    const turns = Math.max(0, Math.floor((stored - start) / 2));
    return {
      turns,
      force: turns >= ACT_HARD_LIMIT,
      suggest: sceneBreak && turns >= ACT_SOFT_LIMIT,
    };
  }

  // ── Récit narré d'un acte (lot 7.3) ───────────────────────────────────

  /**
   * Récit d'un acte pour le JOUEUR. À ne surtout pas confondre avec le résumé
   * de contexte : celui-là s'adresse au modèle et doit être télégraphique,
   * celui-ci s'adresse au joueur et doit être de la prose. Deux générations,
   * deux prompts, deux colonnes en base.
   *
   * Idempotent : un acte déjà narré renvoie l'existant, sauf ?force=1.
   */
  private async narrateAct(meta: SessionMeta, url: URL): Promise<Response> {
    const index = Number(url.searchParams.get("index"));
    if (!Number.isInteger(index) || index < 0) {
      return json({ error: "invalid_index" }, 400);
    }

    // Un récit coûte plus cher qu'une synthèse vocale : il mérite au moins la
    // même protection contre les appels concurrents (deux onglets, double clic).
    const pending = this.narrateInFlight.get(index);
    if (pending) return (await pending).clone();

    const job = this.runNarrateAct(meta, url, index);
    this.narrateInFlight.set(index, job);
    try {
      return (await job).clone();
    } finally {
      this.narrateInFlight.delete(index);
    }
  }

  private async runNarrateAct(
    meta: SessionMeta,
    url: URL,
    index: number,
  ): Promise<Response> {
    const force = url.searchParams.get("force") === "1";

    const act = await this.env.DB.prepare(
      `SELECT act_index, title, context_summary_md, narrated_summary_md,
              turn_start, turn_end
       FROM session_acts WHERE session_id = ? AND act_index = ?`,
    )
      .bind(meta.sessionId, index)
      .first<{
        act_index: number;
        title: string | null;
        context_summary_md: string;
        narrated_summary_md: string | null;
        turn_start: number;
        turn_end: number;
      }>();
    if (!act) return json({ error: "act_not_found" }, 404);

    if (act.narrated_summary_md && !force) {
      return json({ act, generated: false });
    }
    if (!this.env.ANTHROPIC_API_KEY) {
      return json({ error: "narrator_not_configured" }, 503);
    }

    // Les tours d'origine donnent un bien meilleur récit — on ne les purge
    // donc pas à la clôture. Mais le récit doit rester possible sans eux : la
    // fiche de mémoire suffit à raconter, en moins détaillé.
    const turns = (
      await this.listAllTurns({ start: act.turn_start, end: act.turn_end })
    ).filter((t) => t.text.trim() !== "");
    // Les messages doivent commencer par le joueur et alterner : un historique
    // qui débuterait sur le MJ serait refusé par l'API.
    while (turns.length > 0 && turns[0].role === "assistant") turns.shift();

    const messages: Anthropic.MessageParam[] =
      turns.length > 0
        ? [
            ...turns.map(
              (t): Anthropic.MessageParam => ({ role: t.role, content: t.text }),
            ),
            { role: "user", content: NARRATED_ACT_MESSAGE },
          ]
        : [
            {
              role: "user",
              content: buildNarratedFromSummary(act.context_summary_md),
            },
          ];

    let narrated: string;
    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await client.messages.create({
        model: NARRATION_MODEL,
        output_config: NARRATION_OUTPUT,
        max_tokens: MAX_NARRATED_ACT_TOKENS,
        system: await this.systemBlocks(meta),
        messages,
      });
      this.logUsage("récit d'acte", meta.sessionId, response.usage);
      narrated = stripGmTags(
        response.content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join(""),
      ).trim();
      if (!narrated) throw new Error("empty_narration");
    } catch (err) {
      console.error(`[game-session] récit d'acte ${meta.sessionId} :`, err);
      return json({ error: "narration_failed" }, 502);
    }

    await this.env.DB.prepare(
      `UPDATE session_acts SET narrated_summary_md = ?
       WHERE session_id = ? AND act_index = ?`,
    )
      .bind(narrated, meta.sessionId, index)
      .run();

    return json({
      act: { ...act, narrated_summary_md: narrated },
      generated: true,
    });
  }

  /**
   * Récit d'un acte, lu à voix haute. Le MP3 est fabriqué UNE fois puis vit
   * dans R2 : la synthèse est le poste de coût le plus facile à faire exploser
   * par un double clic. Trois garde-fous, du moins cher au plus cher :
   * la clé déjà en base, l'objet déjà dans R2, et la déduplication des appels
   * concurrents sur cette instance de DO.
   */
  private async actAudio(meta: SessionMeta, url: URL): Promise<Response> {
    const index = Number(url.searchParams.get("index"));
    if (!Number.isInteger(index) || index < 0) {
      return json({ error: "invalid_index" }, 400);
    }
    if (!ttsConfigured(this.env)) {
      return json({ error: "tts_not_configured" }, 503);
    }

    const act = await this.env.DB.prepare(
      `SELECT narrated_summary_md, audio_key FROM session_acts
       WHERE session_id = ? AND act_index = ?`,
    )
      .bind(meta.sessionId, index)
      .first<{ narrated_summary_md: string | null; audio_key: string | null }>();
    if (!act) return json({ error: "act_not_found" }, 404);
    if (!act.narrated_summary_md) {
      // Le récit se génère explicitement : on ne déclenche pas une génération
      // de texte ET une synthèse vocale sur un simple clic de lecture.
      return json({ error: "act_not_narrated" }, 409);
    }

    const key = actAudioKey(meta.sessionId, index);
    const existing = await this.env.BUCKET.get(key);
    if (existing) return audioResponse(existing.body);

    const pending = this.audioInFlight.get(index);
    if (pending) {
      const bytes = await pending;
      return bytes
        ? audioResponse(bytes)
        : json({ error: "tts_failed" }, 502);
    }

    const job = this.generateActAudio(meta, index, key, act.narrated_summary_md);
    this.audioInFlight.set(index, job);
    try {
      const bytes = await job;
      if (!bytes) return json({ error: "tts_failed" }, 502);
      return audioResponse(bytes);
    } finally {
      this.audioInFlight.delete(index);
    }
  }

  private async generateActAudio(
    meta: SessionMeta,
    index: number,
    key: string,
    text: string,
  ): Promise<ArrayBuffer | null> {
    try {
      const res = await synthesizeSpeech(
        this.env,
        text.replace(/\*+/g, "").slice(0, MAX_TTS_CHARS),
      );
      if (!res.ok) {
        console.error(`[game-session] tts acte ${meta.sessionId} : ${res.status}`);
        return null;
      }
      const bytes = await res.arrayBuffer();
      await this.env.BUCKET.put(key, bytes, {
        httpMetadata: { contentType: "audio/mpeg" },
      });
      await this.env.DB.prepare(
        `UPDATE session_acts SET audio_key = ?
         WHERE session_id = ? AND act_index = ?`,
      )
        .bind(key, meta.sessionId, index)
        .run();
      return bytes;
    } catch (err) {
      console.error(`[game-session] tts acte ${meta.sessionId} :`, err);
      return null;
    }
  }

  // ── Table partagée : WebSocket, hibernation, présence (lot 8.2) ────────
  //
  // Une session de JDR reste ouverte des heures, avec de longues pauses. Sans
  // l'API d'hibernation, le DO resterait facturé pendant tout ce temps et
  // perdrait ses sockets à chaque réveil. On n'installe donc AUCUN handler
  // d'événement en mémoire : c'est la runtime qui rappelle webSocketMessage /
  // webSocketClose / webSocketError, y compris après une hibernation.

  /**
   * Upgrade WebSocket. L'identité vient des en-têtes posés par le Worker, qui
   * a déjà vérifié le cookie ET l'appartenance : rien de ce qui transite
   * ensuite dans les messages ne peut changer qui l'on est.
   */
  private async acceptSocket(
    meta: SessionMeta,
    request: Request,
  ): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "expected_websocket" }, 426);
    }
    const userId = request.headers.get("x-lf-user-id");
    const role = request.headers.get("x-lf-role") === "host" ? "host" : "player";
    const characterId = request.headers.get("x-lf-character-id") || null;
    if (!userId) return json({ error: "unauthenticated_socket" }, 401);

    // Rattrapage (multi M1) : le client qui revient dit le dernier event vu,
    // « époque:numéro ». Même époque et fil encore couvert : il reçoit la
    // suite, rien de plus. Sinon il repart de l'état complet.
    const since = parseCursor(new URL(request.url).searchParams.get("since"));
    const oldest = this.ring[0]?.seq ?? this.seq + 1;
    const resumable =
      since !== null &&
      since.epoch === this.epoch &&
      since.seq <= this.seq &&
      since.seq >= oldest - 1;

    // L'état se lit AVANT d'accepter le socket : sinon un event diffusé
    // pendant cette lecture lui arriverait avant l'état qu'il complète.
    const snapshot = resumable
      ? null
      : await this.publicState(meta, await this.loadState(meta));

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // Les tags sont interrogeables sans réveiller l'attachement ; ils servent
    // à cibler ou exclure les sockets d'un utilisateur donné.
    this.ctx.acceptWebSocket(server, [`user:${userId}`, `role:${role}`]);
    // L'attachement, lui, survit à l'hibernation : au réveil, la runtime rend
    // des sockets nus, et c'est la seule façon de savoir qui est au bout.
    server.serializeAttachment({ userId, role, characterId } satisfies SocketInfo);

    if (snapshot) {
      // Un socket qui arrive — ou qui revient d'une hibernation — repart de
      // l'état courant ; en plein tour, il reçoit aussi ce tour depuis son
      // début, pour voir la narration en cours plutôt qu'une page figée.
      this.sendTo(server, "state", snapshot);
      if (this.turnStartSeq !== null) this.replay(server, this.turnStartSeq - 1);
    } else {
      this.sendTo(server, "resumed", { since: since!.seq });
      this.replay(server, since!.seq);
    }
    this.sendTo(server, "presence", { members: this.presence() });
    // Un socket qui s'ouvre signale souvent une arrivée à la table.
    this.forgetRoster();
    this.broadcast("member_joined", { user_id: userId, role }, { exclude: server });

    return new Response(null, { status: 101, webSocket: client });
  }

  /** Identité attachée à un socket, relue après hibernation. */
  private socketInfo(ws: WebSocket): SocketInfo | null {
    try {
      return (ws.deserializeAttachment() as SocketInfo) ?? null;
    } catch {
      return null;
    }
  }

  /** Membres actuellement connectés, dédupliqués (un joueur, plusieurs onglets). */
  private presence(): Array<{ user_id: string; role: string }> {
    const seen = new Map<string, { user_id: string; role: string }>();
    for (const ws of this.ctx.getWebSockets()) {
      const info = this.socketInfo(ws);
      if (info) seen.set(info.userId, { user_id: info.userId, role: info.role });
    }
    return [...seen.values()];
  }

  /** Renvoie à un socket les events du fil postérieurs à `after`. */
  private replay(ws: WebSocket, after: number): void {
    for (const entry of this.ring) {
      if (entry.seq <= after) continue;
      try {
        ws.send(entry.payload);
      } catch (err) {
        console.error("[game-session] rattrapage WS :", err);
        return;
      }
    }
  }

  /**
   * Message pour un seul socket. Il ne prend pas de numéro (il n'est pas dans
   * le fil) mais porte le curseur courant : un état reçu vaut « j'ai tout vu
   * jusqu'ici ».
   */
  private sendTo(ws: WebSocket, event: string, data: unknown): void {
    try {
      ws.send(JSON.stringify({ event, data, seq: this.seq, epoch: this.epoch }));
    } catch (err) {
      // Socket mort : jamais fatal, et surtout jamais propagé à l'appelant.
      console.error(`[game-session] envoi WS :`, err);
    }
  }

  /**
   * Diffuse un event à toute la table. Une exception d'envoi sur un client ne
   * doit JAMAIS interrompre la narration des autres — d'où le try/catch par
   * socket plutôt qu'un Promise.all qui échouerait en bloc.
   *
   * `excludeUser` sert au chemin SSE : l'auteur du tour reçoit déjà tout par
   * son flux, il ne doit pas voir chaque event en double.
   */
  private broadcast(
    event: string,
    data: unknown,
    opts: { exclude?: WebSocket; excludeUser?: string | null } = {},
  ): void {
    const seq = ++this.seq;
    const payload = JSON.stringify({ event, data, seq, epoch: this.epoch });
    this.ring.push({ seq, payload });
    if (this.ring.length > EVENT_RING_MAX) {
      this.ring.splice(0, this.ring.length - EVENT_RING_MAX);
    }
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === opts.exclude) continue;
      if (opts.excludeUser && this.socketInfo(ws)?.userId === opts.excludeUser) {
        continue;
      }
      try {
        ws.send(payload);
      } catch (err) {
        console.error("[game-session] diffusion WS :", err);
      }
    }
  }

  // Handlers d'hibernation : rappelés par la runtime, y compris au réveil.

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Le seul message accepté est un battement de cœur. Aucune identité, aucun
    // ordre de jeu ne transite par ici : l'authentification s'est faite à
    // l'upgrade, et un message WS n'est pas une requête authentifiée.
    if (typeof message !== "string") return;
    try {
      if ((JSON.parse(message) as { type?: string }).type === "ping") {
        this.sendTo(ws, "pong", {});
      }
    } catch {
      /* message illisible : ignoré */
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.onSocketGone(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.onSocketGone(ws);
  }

  private onSocketGone(ws: WebSocket): void {
    const info = this.socketInfo(ws);
    if (!info) return;
    // Le socket qui part est encore listé par getWebSockets() : on l'exclut
    // pour ne pas annoncer présent quelqu'un qui vient de fermer son onglet.
    const others = this.ctx
      .getWebSockets()
      .filter((other) => other !== ws)
      .map((other) => this.socketInfo(other))
      .filter((i): i is SocketInfo => i !== null);
    const stillHere = others.some((i) => i.userId === info.userId);

    // Plusieurs onglets pour un même joueur : il n'est parti que quand le
    // dernier se ferme.
    if (!stillHere) {
      this.broadcast("member_left", { user_id: info.userId }, { exclude: ws });
    }
    const seen = new Map<string, { user_id: string; role: string }>();
    for (const i of others) seen.set(i.userId, { user_id: i.userId, role: i.role });
    this.broadcast("presence", { members: [...seen.values()] }, { exclude: ws });
  }

  // ── Génération streamée (setup et turn) ───────────────────────────────

  private async generate(
    meta: SessionMeta,
    state: GameState,
    // sent : contexte de tour + saisie, envoyé au modèle ; stored : saisie
    // seule, persistée dans l'historique (préfixe stable → cache de prompt).
    text: { sent: string; stored: string },
    consumedRoll: RollResult | null = null,
    opts: {
      becomePlaying?: boolean;
      actor?: Actor;
      /** Personnages ayant agi ce tour : les balises d'état s'y rapportent. */
      actingCharacters?: Array<{ key: string; name: string | null }>;
      talk?: Talk | null;
    } = {},
  ): Promise<Response> {
    if (!this.env.ANTHROPIC_API_KEY) {
      return json({ error: "narrator_not_configured" }, 503);
    }
    const system = await this.systemBlocks(meta);
    const messages = await this.buildMessages(text.sent);

    // À une table, UN seul transport (multi M1) : tout le monde, auteur de
    // l'action compris, reçoit le tour par WebSocket. La requête rend tout de
    // suite un 202 ; la narration continue ici, et le DO reste en vie tant que
    // le flux sortant vers le modèle est ouvert. Deux chemins de fin de tour
    // (SSE pour l'un, socket pour les autres) avaient divergé trois fois.
    const table = (meta.mode ?? "solo") === "table";
    const { readable, writable } = table
      ? { readable: null, writable: new WritableStream() }
      : new TransformStream();
    const running = this.pump(
      writable,
      meta,
      state,
      text.stored,
      system,
      messages,
      consumedRoll,
      Boolean(opts.becomePlaying),
      opts.actor ?? { userId: null, characterId: null },
      opts.actingCharacters ?? [],
      opts.talk ?? null,
      table,
    );
    if (!readable) {
      this.ctx.waitUntil(running);
      return json(
        {
          status: "resolving",
          characters: (opts.actingCharacters ?? []).map((c) => c.key),
        },
        202,
      );
    }
    // Le DO reste actif tant que la réponse streamée est ouverte.
    void running;

    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      },
    });
  }

  private async pump(
    writable: WritableStream,
    meta: SessionMeta,
    state: GameState,
    storedText: string,
    system: Anthropic.TextBlockParam[],
    messages: Anthropic.MessageParam[],
    consumedRoll: RollResult | null,
    becomePlaying: boolean,
    actor: Actor,
    actingCharacters: Array<{ key: string; name: string | null }>,
    talk: Talk | null = null,
    table = false,
  ): Promise<void> {
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    let failed = false;

    // Commentaire SSE : le parser du client l'ignore (ni `event:` ni `data:`),
    // mais il repousse son timeout d'inactivité — c'est tout ce qu'on demande.
    let battement: ReturnType<typeof setInterval> | null = null;
    const stopBattement = () => {
      if (battement === null) return;
      clearInterval(battement);
      battement = null;
    };
    // Le signe de vie sert le flux SSE du solo ; à une table, personne ne
    // tient de flux (le socket a son propre battement).
    // Dernière écriture sur le flux : le battement ne parle que dans les
    // silences. Il ne s'arrête plus au premier mot — entre la narration et
    // scene_update, le modèle peut réfléchir puis écrire la scène (jamais
    // relayée au client) bien plus de 20 s, et le client coupait le tour.
    let derniereEcriture = 0;
    const signeDeVie = () => {
      if (table) return Promise.resolve();
      derniereEcriture = Date.now();
      return writer.write(encoder.encode(`: attente du narrateur\n\n`));
    };
    // Un seul geste, deux transports : le SSE pour l'auteur du tour (qui tient
    // la requête ouverte) et le WebSocket pour le reste de la table. L'auteur
    // est exclu de la diffusion, sinon il verrait tout en double s'il a aussi
    // un socket ouvert.
    const send = (event: string, data: unknown) => {
      derniereEcriture = Date.now();
      if (table) {
        // Tout le monde, l'auteur du tour compris : un seul chemin.
        this.broadcast(event, data);
        return Promise.resolve();
      }
      this.broadcast(event, data, { excludeUser: actor.userId });
      return writer.write(
        encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
      );
    };
    // Les sièges de la table : le MJ désigne les personnages par J1, J2…
    // Une lecture ratée ne bloque pas le tour : tout revient alors à l'acteur.
    const seated = await this.seatedRoster(meta).catch((): SeatedCharacter[] => []);

    // Trace de la scène 1 dans KV (lisible hors du Worker) : « started » sans
    // « done » ni « error » dit un flux mort en silence, que le joueur voit
    // comme une simple interruption.
    if (becomePlaying) await this.traceGeneration(meta.sessionId, { phase: "started" });

    try {
      // Le tout premier octet part AVANT l'appel au modèle : le client arme son
      // timeout dès les en-têtes, or rien ne lui parvenait jusqu'au premier
      // mot du MJ. C'est tout l'intervalle de réflexion qui n'était pas couvert.
      await signeDeVie();
      battement = setInterval(() => {
        if (Date.now() - derniereEcriture < FIRST_TOKEN_HEARTBEAT_MS) return;
        void signeDeVie().catch(() => {});
      }, FIRST_TOKEN_HEARTBEAT_MS / 2);

      // Un socket qui arrive maintenant reçoit l'état, puis ce tour d'ici.
      if (table) this.turnStartSeq = this.seq + 1;
      this.broadcast("turn_resolving", {
        characters: actingCharacters.map((c) => c.key),
      });
      // À une table, /roll l'a déjà montré à tous (et le lanceur l'a animé) :
      // le rediffuser ici l'affichait deux fois.
      if (consumedRoll && !table) await send("roll", consumedRoll);

      const client = new Anthropic({
        apiKey: this.env.ANTHROPIC_API_KEY!,
      });
      const stream = await retryOnGrammar(async () => client.messages.create({
        model: NARRATION_MODEL,
        output_config: NARRATION_OUTPUT,
        max_tokens: MAX_NARRATION_TOKENS,
        system,
        tools: [sceneTool()],
        messages,
        stream: true,
      }));

      const parser = new GmStreamParser();
      // Les balises d'état du MJ portent sur le personnage qui vient d'agir :
      // c'est SON Souffle qui se dépense, SES compétences qui progressent.
      const defautKey = actingCharacters[0]?.key
        ?? stateKey(actor.characterId ?? meta.characterId);
      // Personnages effectivement modifiés par ce tour : eux seuls seront
      // réécrits à la persistance. Ce qui a bougé ailleurs pendant la
      // narration (un jet lancé par un autre joueur) doit survivre.
      const touches = new Set<string>([defautKey]);
      // À une table, le MJ dit de QUI il parle par son siège (J2), ou par son
      // nom exact dans une partie commencée avant les sièges. Sans rien — cas
      // du solo, et du tour sans ambiguïté — l'état revient au personnage qui
      // vient d'agir. Tout le roster compte, pas seulement ceux qui ont agi :
      // le MJ peut demander un jet à quelqu'un qui n'a rien soumis.
      const cleDe = (qui?: string): string =>
        (table ? resolveSeat(qui, seated) : null) ?? defautKey;
      const cible = (qui?: string): CharacterState =>
        characterState(state, cleDe(qui));
      const me = characterState(state, defautKey);
      const inventions =
        (await this.ctx.storage.get<Invention[]>("inventions")) ?? [];
      let raw = "";
      // Une frontière d'acte se greffe sur un signal que le MJ émet déjà :
      // <scene_break/>. On coupe donc sur une rupture narrative choisie par
      // le narrateur, jamais au milieu d'une scène.
      let sceneBreak = false;
      // Le MJ vient-il de fixer l'ordre ? Si oui, la main ne passe pas au
      // suivant à la fin de ce tour : le premier nommé n'aurait jamais joué.
      let ordreVientDEtreFixe = false;
      // Les personnages à qui la scène donne des options (clés d'état).
      let choixPour: string[] = [];

      const handle = async (chunk: {
        text: string;
        events: GmTagEvent[];
      }): Promise<void> => {
        if (chunk.text) await send("narration", { text: chunk.text });
        for (const event of chunk.events) {
          switch (event.type) {
            case "roll_request": {
              const pj = cible(event.character);
              touches.add(cleDe(event.character));
              // Poignée définitive DÈS la demande : palier des compétences
              // engagées, puis bonus de fiche oubliés. Calculée au lancer,
              // elle donnait parfois un dé de plus que la carte n'en annonçait.
              const request = await this.auditedRoll(
                meta,
                applySkillTiers(normalizeRollRequest(event.request), pj.skills ?? []),
                await this.sheetOf(meta, cleDe(event.character)),
              );
              pj.pending_roll = request;
              pj.pending_roll_final = true;
              await send("state_patch", {
                character_id: cleDe(event.character),
                pending_roll: request,
              });
              break;
            }
            case "souffle_delta": {
              const pj = cible(event.character);
              touches.add(cleDe(event.character));
              pj.souffle = applySouffleDelta(pj.souffle, event.delta);
              await send("state_patch", {
                character_id: cleDe(event.character),
                souffle: pj.souffle,
              });
              break;
            }
            case "turn_mode": {
              // C'est le MJ qui sait quand un combat commence. Le régime est
              // persisté : il vaut pour les tours suivants, pas seulement
              // celui-ci. L'ordre arrive en sièges : il est rangé en clés
              // d'état (qui font foi) et en noms (pour l'affichage).
              const keys = [
                ...new Set(
                  event.order
                    .map((qui) => resolveSeat(qui, seated))
                    .filter((k): k is string => k !== null),
                ),
              ];
              // Le MJ redit souvent le régime en cours. Le reprendre comme un
              // nouvel ordre remettait la main au premier à chaque tour : en
              // tour par tour, c'était toujours à J1.
              const actuel = await this.turnMode();
              const memeOrdre =
                keys.length === 0 ||
                (actuel.keys ?? []).join(",") === keys.join(",");
              console.log(
                `[game-session] régime ${meta.sessionId} : ${event.value}`,
                { ordre: keys.length, inchange: actuel.value === event.value && memeOrdre },
              );
              if (actuel.value === event.value && (event.value === "simultaneous" || memeOrdre)) {
                break;
              }
              ordreVientDEtreFixe = true;
              const order = keys.map(
                (k) => seated.find((r) => r.key === k)?.name ?? "Joueur",
              );
              await this.ctx.storage.put({
                turn_mode: { value: event.value, order, keys } satisfies TurnMode,
                // Nouvel ordre : on repart de son premier nom.
                turn_order_index: 0,
              });
              await send("turn_mode_changed", {
                value: event.value,
                order,
                order_ids: keys,
              });
              break;
            }
            case "scene_break":
              sceneBreak = true;
              await send("scene_break", {});
              break;
            case "invention":
              // Invisible pour le joueur ; deviendra un canon_proposal (M5).
              inventions.push({
                axis: event.axis,
                content: event.content,
                turn: state.turn_count + 1,
              });
              break;
            case "skill_update": {
              // Mémoire longue : la compétence survit à la fenêtre d'historique.
              const pj = cible(event.character);
              touches.add(cleDe(event.character));
              pj.skills ??= [];
              if (applySkillUpdate(pj.skills, event.name, event.tier, event.note)) {
                await send("state_patch", {
                  character_id: cleDe(event.character),
                  skills: pj.skills,
                });
              }
              break;
            }
            case "fact":
              // Les faits sont collectifs : ils n'appartiennent à personne.
              if (addFact(state.facts, event.text)) {
                await send("state_patch", { facts: state.facts });
              }
              break;
          }
        }
      };

      // L'appel scene_update arrive en fin de tour, en fragments JSON.
      let sceneCall: { id: string; json: string } | null = null;
      let stopReason: string | null = null;
      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          raw += event.delta.text;
          await handle(parser.feed(event.delta.text));
        } else if (
          event.type === "content_block_start" &&
          event.content_block.type === "tool_use" &&
          event.content_block.name === SCENE_TOOL_NAME
        ) {
          sceneCall = { id: event.content_block.id, json: "" };
        } else if (
          event.type === "content_block_delta" &&
          event.delta.type === "input_json_delta" &&
          sceneCall
        ) {
          sceneCall.json += event.delta.partial_json;
        } else if (event.type === "message_start") {
          // Le coût du préfixe se lit ici, et nulle part ailleurs.
          this.logUsage("narration", meta.sessionId, event.message.usage);
        } else if (event.type === "message_delta") {
          // La sortie réelle (réflexion comprise) et la raison de l'arrêt :
          // c'est ce qui dit si une scène tronquée vient du plafond.
          stopReason = event.delta.stop_reason;
          console.log(
            `[game-session] fin de narration ${meta.sessionId} :`,
            JSON.stringify({
              stop_reason: stopReason,
              output: event.usage.output_tokens,
              scene: sceneCall !== null,
            }),
          );
        }
      }
      await handle(parser.flush());

      // MJ v2 : la scène apporte l'état (mêmes événements que les balises,
      // donc même logique d'application) et les options. Un JSON tronqué
      // (max_tokens) ou absent laisse scene à null : le filet de relance
      // ci-dessous prend le relais, comme avant le protocole.
      let scene: Scene | null = null;
      let sceneInput: unknown = null;
      if (sceneCall) {
        try {
          sceneInput = JSON.parse(sceneCall.json || "{}");
        } catch (err) {
          // Coupée par le plafond : on garde ce qui est lisible (les options
          // sont en tête du schéma) plutôt que de tout jeter.
          sceneInput = repairJson(sceneCall.json);
          console.error(
            `[game-session] scene_update tronquée ${meta.sessionId} (${sceneInput ? "réparée" : "perdue"}) :`,
            err,
          );
        }
        if (sceneInput) scene = normalizeScene(sceneInput);
        // Choix décisif : jamais à une table (pas de cartes là-bas), et jamais
        // deux de suite — trop tôt après le précédent, il redevient une simple
        // série d'options. Le MJ est prévenu, mais le serveur tranche.
        if (scene?.pivot) {
          const lastPivot = (await this.ctx.storage.get<number>("last_pivot_turn")) ?? null;
          const thisTurn = (state.turn_count ?? 0) + 1;
          if (table || (lastPivot !== null && thisTurn - lastPivot < PIVOT_COOLDOWN_TURNS)) {
            scene = demotePivot(scene);
          }
        }
        // En conversation, les répliques suffisent : pas d'éléments de décor.
        if (scene && talk && talk.phase !== "close") scene = { ...scene, hotspots: [] };
      }
      // Ce que le joueur voit : la narration, puis les options en puces — le
      // format que l'ancien front sait lire, jusqu'à l'écran de scène (R3).
      let display = raw;
      if (scene) {
        await handle({ text: "", events: sceneEvents(scene) });
        // Ce que les joueurs reçoivent : des noms et des character_id, jamais
        // les sièges, qui ne servent qu'entre le MJ et le serveur. Le solo
        // garde sa scène telle quelle.
        const shown = table ? seatScene(scene, seated) : scene;
        choixPour = shown.choices
          .map((g) => (g as { character_id?: string | null }).character_id)
          .filter((k): k is string => Boolean(k));
        // Ancien front : un choix décisif s'y lit comme des options en puces.
        const options = renderChoices(shown.pivot ? demotePivot(shown).choices : shown.choices);
        if (options) {
          const joined = (raw.trim() ? "\n\n" : "") + options;
          await send("narration", { text: joined });
          display += joined;
        }
        // Lieu et PNJ reliés au codex : le tour suivant reçoit leurs fiches,
        // et l'écran de scène (R3) leurs portraits et décors.
        const refs = resolveSceneRefs(scene, await this.ensureCodex(meta.bibleId));
        await this.ctx.storage.put("scene_refs", refs);
        // Journal du menu de jeu (R4) : lieux et rencontres d'après la scène,
        // quêtes et objets d'après le patch.
        {
          const turnNo = (state.turn_count ?? 0) + 1;
          const codex = await this.ensureCodex(meta.bibleId);
          const journal = applyJournalPatch(
            recordScene(readJournal(await this.ctx.storage.get("journal")), refs, turnNo),
            scene.patch,
            codex,
            turnNo,
          );
          await this.ctx.storage.put("journal", journal);
          // Quelques centaines d'octets : le menu reste à jour sans recharger.
          await send("journal", journal);
        }
        // Dernière scène, pour l'écran de scène à la reprise (R3) : décor,
        // présents, éléments cliquables et options. Le patch est déjà appliqué.
        await this.ctx.storage.put("last_scene", {
          location: scene.location,
          present: scene.present,
          hotspots: scene.hotspots,
          choices: shown.choices,
          pivot: shown.pivot,
          refs,
          // Conversation en cours, pour la rouvrir à la reprise.
          talk: talk && talk.phase !== "close" ? talk.with : null,
        });
        console.log(`[game-session] scène reliée ${meta.sessionId} :`, {
          lieu: refs.location ? Boolean(refs.location.id) : null,
          // Noms restés sans fiche : de quoi juger si le MJ invente ou s'écarte
          // des noms du codex.
          sans_fiche: [refs.location, ...refs.present]
            .filter((r) => r && !r.id)
            .map((r) => r!.name),
          pnj: `${refs.present.filter((p) => p.id).length}/${refs.present.length}`,
          codex: (await this.ensureCodex(meta.bibleId)).length,
        });
        await send("scene", { ...shown, refs });
      }

      // Garde-fou de fin de tour (§7) : si le tour retombe fermé (ni question
      // ni options) ET qu'aucun jet n'est en attente, on relance le modèle
      // pour une vraie relance — filet best-effort, invisible pour le joueur.
      if (
        !me.pending_roll &&
        // Filet de secours seulement : quand la scène est là, ses options
        // (champ requis) font la clôture du tour, même vide.
        !scene &&
        !turnEndsOpen(stripGmTags(display))
      ) {
        try {
          const relance = await retryOnGrammar(async () => client.messages.create(
            {
              model: NARRATION_MODEL,
              output_config: NARRATION_OUTPUT,
              max_tokens: MAX_RELANCE_TOKENS,
              system,
              // L'historique peut contenir des tool_use : l'outil doit être
              // déclaré, mais la relance attend du texte.
              tools: [sceneTool()],
              tool_choice: { type: "none" },
              messages: [
                ...messages,
                { role: "assistant", content: raw },
                { role: "user", content: RELANCE_MESSAGE },
              ],
            },
            { maxRetries: 0 },
          ));
          const clean = stripGmTags(
            relance.content
              .filter((b) => b.type === "text")
              .map((b) => b.text)
              .join(""),
          ).trim();
          if (clean) {
            const joined = "\n\n" + clean;
            await send("narration", { text: joined });
            raw += joined;
            display += joined;
          }
        } catch (err) {
          console.error(`[game-session] relance ${meta.sessionId} :`, err);
        }
      }

      // Persistance atomique du tour (user + assistant) et de l'état. Le
      // passage en 'playing' (scène 1) n'est commité qu'ici, au succès.
      const stored =
        (await this.ctx.storage.get<number>("turn_count_stored")) ?? 0;

      // Fusion plutôt qu'écrasement. `state` a été chargé AVANT l'appel au
      // modèle, il y a des dizaines de secondes ; entre-temps un autre joueur
      // a pu lancer son dé, et réécrire le blob entier annulerait son jet
      // (il l'aurait vu tomber, puis on le lui redemanderait).
      const frais = await this.loadState(meta);
      for (const key of touches) {
        frais.characters[key] = characterState(state, key);
      }
      frais.facts = state.facts;
      frais.turn_count = (frais.turn_count ?? 0) + 1;
      state.turn_count = frais.turn_count;

      if (becomePlaying) meta.status = "playing";
      // Le tour devient de l'état : un socket qui arrive désormais le lit
      // dans /state, il ne doit plus le recevoir en events en plus.
      this.turnStartSeq = null;
      await this.ctx.storage.put({
        [turnKey(stored)]: {
          role: "user",
          text: storedText,
          ...(talk ? { talk } : {}),
        } as StoredTurn,
        [turnKey(stored + 1)]: {
          ...(scene && sceneCall
            ? {
                role: "assistant" as const,
                text: display,
                model_text: raw,
                scene: { id: sceneCall.id, input: sceneInput },
              }
            : { role: "assistant" as const, text: display }),
          ...(talk ? { talk } : {}),
        } satisfies StoredTurn,
        turn_count_stored: stored + 2,
        state: frais,
        inventions,
        ...(becomePlaying ? { meta } : {}),
        ...(scene?.pivot ? { last_pivot_turn: frais.turn_count } : {}),
      });
      // Les événements de l'auteur remis au MJ pour ce tour sont désormais
      // dans l'histoire : ils ne lui seront plus présentés comme à venir.
      {
        const direction = readDirection(await this.ctx.storage.get("direction"));
        if (direction.events.some((e) => e.delivered_turn === null)) {
          await this.ctx.storage.put(
            "direction",
            markDelivered(direction, this.directionSentAt, frais.turn_count),
          );
        }
      }
      if (becomePlaying) {
        await this.env.DB.prepare(
          `UPDATE game_sessions SET status = 'playing' WHERE id = ?`,
        )
          .bind(meta.sessionId)
          .run();
      }
      // Séquentiel : la main passe au suivant maintenant que le tour est joué.
      // La suite d'un jet ne fait pas tourner la main.
      const tenu = table && Boolean(await this.ctx.storage.get<boolean>("turn_order_hold"));
      if (tenu) await this.ctx.storage.delete("turn_order_hold");
      if (!ordreVientDEtreFixe && !tenu) await this.advanceTurnOrder(meta);
      else {
        const mode = await this.turnMode();
        // Le MJ passe en tour par tour en s'adressant à quelqu'un : c'est à
        // lui de jouer, pas forcément au premier de l'ordre — sinon ses
        // options étaient balayées par le tour d'un autre.
        if (ordreVientDEtreFixe && mode.value === "sequential" && mode.keys?.length) {
          const i = mode.keys.findIndex((k) => choixPour.includes(k));
          if (i > 0) await this.ctx.storage.put("turn_order_index", i);
        }
        const suivant = await this.expectedPlayer(meta, mode);
        if (suivant) {
          this.broadcast("awaiting_player", { name: suivant.name, character_id: suivant.key });
        }
      }
      // Les actions résolues sont désormais dans l'histoire.
      await this.ctx.storage.delete("resolving_actions");

      if (becomePlaying) await this.traceGeneration(meta.sessionId, { phase: "done" });
      await send("done", {
        turn: state.turn_count,
        souffle: me.souffle,
        character_id: defautKey,
      });

      // Bornes d'acte, APRÈS le `done` : le tour est validé et lisible pour le
      // joueur, qui lit pendant que le résumé se fabrique. Le flux est encore
      // ouvert, l'UI reçoit donc la suite sans second aller-retour.
      const verdict = await this.actVerdict(sceneBreak);
      if (verdict.force) {
        // Le résumé prend plusieurs secondes. Sans signe de vie, le timeout
        // d'inactivité du client (20 s) couperait le flux et l'event de
        // clôture serait perdu : le joueur garderait un état périmé jusqu'au
        // prochain rechargement. On annonce donc la clôture, puis on tient la
        // connexion éveillée pendant la génération.
        await send("act_closing", {});
        const beat = setInterval(() => {
          void send("act_closing", {}).catch(() => {});
        }, ACT_CLOSING_HEARTBEAT_MS);
        try {
          const res = await this.closeAct(meta, "forced");
          if (res.ok) {
            const { act } = (await res.json()) as { act: ClosedAct };
            await send("act_closed", { act, forced: true });
          } else {
            // Clôture ratée : le joueur doit récupérer la main, l'acte reste
            // ouvert et la borne dure retentera au tour suivant.
            await send("act_close_failed", {});
          }
        } finally {
          clearInterval(beat);
        }
      } else if (verdict.suggest) {
        await send("act_close_suggested", { turns: verdict.turns });
      }
    } catch (err) {
      console.error(`[game-session] génération ${meta.sessionId} :`, err);
      failed = true;
      await this.traceGeneration(meta.sessionId, {
        phase: "error",
        ...failureReason(err),
        name: err instanceof Error ? err.name : null,
        stack: err instanceof Error ? (err.stack ?? "").slice(0, 1500) : null,
        becomePlaying,
      });
      try {
        // La RAISON voyage avec l'erreur. Sans elle, une clé absente, un quota
        // dépassé et une coupure réseau donnent au joueur le même bandeau
        // muet — indiagnosticable depuis un téléphone, et donc jamais corrigé.
        await send("error", { error: "generation_failed", ...failureReason(err) });
      } catch {
        // flux déjà fermé côté client
      }
    } finally {
      stopBattement();
      this.turnStartSeq = null;
      // Le verrou tombe au succès comme à l'échec : une génération ratée ne
      // doit pas geler la table pour toujours. À une table, les actions du
      // tour raté reviennent en attente : personne ne tient de flux pour les
      // renvoyer, elles doivent survivre côté serveur.
      if (table && failed) {
        const restored = await this.restoreActions();
        this.broadcast("turn_waiting", {
          submitted: restored.map((a) => stateKey(a.characterId)),
          queued: false,
          failed: true,
        });
      } else {
        await this.releaseLock();
      }
      try {
        await writer.close();
      } catch {
        // idem
      }
      // Actions arrivées pendant la narration : elles n'ont jamais été
      // perdues, elles composent le tour suivant. Pas après un échec : on ne
      // relance pas en boucle un narrateur en panne, la table rejouera.
      if (!failed) await this.drainQueuedActions(meta);
    }
  }

  /**
   * Relance un tour si des actions se sont accumulées pendant la narration.
   * Personne ne tient de flux ici : la table reçoit tout par WebSocket.
   */
  private async drainQueuedActions(meta: SessionMeta): Promise<void> {
    if ((meta.mode ?? "solo") !== "table") return;
    const actions =
      (await this.ctx.storage.get<PendingAction[]>("pending_actions")) ?? [];
    if (actions.length === 0) return;
    if (!(await this.everyoneSubmitted(meta, actions))) {
      this.broadcast("turn_waiting", {
        submitted: actions.map((a) => stateKey(a.characterId)),
        queued: false,
      });
      return;
    }
    const res = await this.resolveTurn(meta, {
      userId: null,
      characterId: null,
    });
    void res.body?.pipeTo(new WritableStream());
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  /**
   * État de jeu, relu et remis à la forme courante. Une partie ouverte avant
   * la table partagée avait tout à plat au niveau session : elle se relit
   * comme l'état de son unique personnage, sans perte.
   */
  private async loadState(meta: SessionMeta): Promise<GameState> {
    const raw = await this.ctx.storage.get<GameState>("state");
    return migrateGameState(raw, meta.characterId);
  }

  /** État du personnage qui agit — le sien, jamais celui de la table. */
  private async actorState(
    meta: SessionMeta,
    actor: Actor,
  ): Promise<{ state: GameState; me: CharacterState; key: string }> {
    const state = await this.loadState(meta);
    // Le repli sur le personnage de la session n'a de sens qu'en SOLO, où il
    // n'y en a qu'un. À une table, il ferait dépenser le Souffle de l'hôte à
    // un joueur sans fiche, et deux joueurs sans fiche partageraient un même
    // état — d'où le garde, en amont, dans turn() et roll().
    const characterId = actor.characterId ?? meta.characterId;
    return {
      state,
      me: characterState(state, characterId),
      key: stateKey(characterId),
    };
  }

  /**
   * À une table, agir suppose d'incarner quelqu'un. Un membre qui a rejoint la
   * partie en cours n'a pas encore choisi : il doit le faire avant de jouer.
   */
  private seated(meta: SessionMeta, actor: Actor): Response | null {
    if ((meta.mode ?? "solo") !== "table") return null;
    if (actor.characterId) return null;
    return json({ error: "character_required" }, 409);
  }

  /**
   * Qui est à la table, dans l'ordre d'arrivée. Sert au contexte de tour : le
   * MJ doit savoir à qui il s'adresse. Une session d'avant la table partagée
   * (aucune ligne de membre) retombe sur le personnage de la session.
   */
  private async roster(meta: SessionMeta): Promise<RosterEntry[]> {
    // Mémoïsé pour la durée du tour : il était relu deux fois par tour (une
    // pour assembler les actions, une pour le contexte), y compris en solo où
    // la réponse tient en une ligne et ne change jamais.
    if (this.rosterCache) return this.rosterCache;
    const { results } = await this.env.DB.prepare(
      `SELECT sm.character_id, ch.name, ch.sheet_json
       FROM session_members sm
       LEFT JOIN characters ch ON ch.id = sm.character_id
       WHERE sm.session_id = ? ORDER BY sm.joined_at`,
    )
      .bind(meta.sessionId)
      .all<{
        character_id: string | null;
        name: string | null;
        sheet_json: string | null;
      }>();
    // La fiche est relue ICI, à chaque tour, jamais figée à l'init : c'est
    // tout le point. En solo elle est déjà dans le prompt système — la
    // répéter changerait le message de tour pour rien.
    const table = (meta.mode ?? "solo") === "table";
    // Sièges (multi M1) : donnés à la première apparition d'un personnage et
    // persistés, pour que J2 reste la même personne toute la partie.
    let seats: SeatMap = {};
    if (table) {
      const assis = results
        .filter((r) => r.character_id)
        .map((r) => stateKey(r.character_id));
      const stored = (await this.ctx.storage.get<SeatMap>("seats")) ?? {};
      const next = assignSeats(stored, assis);
      seats = next.seats;
      if (next.changed) await this.ctx.storage.put("seats", seats);
    }
    this.rosterCache =
      results.length === 0
        ? [{ characterId: meta.characterId, name: meta.characterName }]
        : results.map((r) => ({
            characterId: r.character_id,
            name: r.name,
            ...(table
              ? {
                  sheet: r.sheet_json,
                  seat: r.character_id ? (seats[stateKey(r.character_id)] ?? null) : null,
                }
              : {}),
          }));
    return this.rosterCache;
  }

  /** La table vue par le rattachement des sièges : clé d'état, siège, nom. */
  private async seatedRoster(meta: SessionMeta): Promise<SeatedCharacter[]> {
    return (await this.roster(meta)).map((r) => ({
      key: stateKey(r.characterId),
      seat: r.seat ?? null,
      name: r.name,
    }));
  }

  /** À invalider dès que la composition de la table peut avoir changé. */
  private forgetRoster(): void {
    this.rosterCache = null;
  }

  /**
   * Bloc d'état volatile du tour, roster compris. Il voyage dans le message
   * joueur et JAMAIS dans le prompt système : celui-ci est en cache ephemeral
   * et doit rester identique à l'octet près, or les joueurs vont et viennent.
   */
  private async turnContext(
    meta: SessionMeta,
    state: GameState,
    canonExcerpts?: string | null,
  ): Promise<string> {
    const refs = (await this.ctx.storage.get<SceneRefs>("scene_refs")) ?? null;
    const roster = await this.roster(meta);
    const codex = await this.ensureCodex(meta.bibleId);
    const players = buildPlayerSheets(
      [...roster.map((r) => r.name ?? ""), meta.characterName ?? ""],
      codex,
    );
    return buildTurnContext(state, {
      characters: turnCharacters(state, roster),
      canonExcerpts,
      playerSheets: players.text,
      sceneSheets: buildSceneSheets(refs, codex, players.ids),
      journal: buildJournalContext(readJournal(await this.ctx.storage.get("journal"))),
      turnOrder: await this.turnOrderContext(meta),
      direction: await this.directionContext(meta, state),
    });
  }

  /**
   * Instant où les consignes de l'auteur ont été remises au MJ : à la fin du
   * tour, seuls les événements arrivés AVANT sont marqués reçus (un événement
   * ajouté pendant la narration attend le tour suivant).
   */
  private directionSentAt = 0;

  private async directionContext(meta: SessionMeta, state: GameState): Promise<string> {
    this.directionSentAt = Date.now();
    return buildDirectionContext({
      direction: readDirection(await this.ctx.storage.get("direction")),
      initialTrame: meta.trame,
      turn: (state.turn_count ?? 0) + 1,
      lastPivotTurn: (await this.ctx.storage.get<number>("last_pivot_turn")) ?? null,
    });
  }

  /** Fil rouge en vigueur : celui revu en cours de partie, sinon celui de l'init. */
  private async liveTrame(meta: SessionMeta): Promise<string | null> {
    const d = readDirection(await this.ctx.storage.get("direction"));
    return d.trame !== undefined ? d.trame : meta.trame;
  }

  /**
   * L'auteur oriente une partie EN COURS : un événement à faire advenir, ou un
   * fil rouge revu. Rien ne touche au prompt système (son cache tient) : tout
   * passe par le contexte du tour suivant.
   */
  private async setDirection(meta: SessionMeta, body: unknown): Promise<Response> {
    if (meta.status !== "playing") {
      return json({ error: "invalid_status", status: meta.status }, 409);
    }
    const b = (body ?? {}) as { trame?: unknown; event?: unknown; cancel_event?: unknown };
    const direction = readDirection(await this.ctx.storage.get("direction"));
    let changed = false;

    if (b.trame !== undefined) {
      const trame = normalizeTrame(b.trame);
      if (trame === undefined) return json({ error: "invalid_trame" }, 400);
      direction.trame = trame;
      changed = true;
      await this.env.DB.prepare(`UPDATE game_sessions SET trame = ? WHERE id = ?`)
        .bind(trame, meta.sessionId)
        .run();
    }
    if (b.event !== undefined) {
      const text = normalizeEvent(b.event);
      if (!text) return json({ error: "invalid_event" }, 400);
      if (direction.events.filter((e) => e.delivered_turn === null).length >= MAX_PENDING_EVENTS) {
        return json({ error: "too_many_events" }, 409);
      }
      direction.events.push({ id: crypto.randomUUID(), text, created_at: Date.now(), delivered_turn: null });
      changed = true;
    }
    if (typeof b.cancel_event === "string") {
      // Seul un événement que le MJ n'a pas encore reçu peut être retiré.
      const before = direction.events.length;
      direction.events = direction.events.filter(
        (e) => !(e.id === b.cancel_event && e.delivered_turn === null),
      );
      if (direction.events.length === before) return json({ error: "event_not_found" }, 404);
      changed = true;
    }
    if (!changed) return json({ error: "nothing_to_change" }, 400);
    // L'historique reste court : les 20 derniers suffisent à l'écran.
    direction.events = direction.events.slice(-20);
    await this.ctx.storage.put("direction", direction);
    return json({ direction: this.publicDirection(meta, direction) });
  }

  private publicDirection(meta: SessionMeta, direction: Direction) {
    return {
      trame: direction.trame !== undefined ? direction.trame : meta.trame,
      events: direction.events.map((e) => ({
        id: e.id,
        text: e.text,
        created_at: e.created_at,
        pending: e.delivered_turn === null,
      })),
    };
  }

  /**
   * Ce qu'une suite hérite de cette partie : son histoire résumée, ses faits,
   * ses quêtes ouvertes et son sac. Lu par la route de création de la suite.
   */
  /**
   * « Précédemment » rédigé d'après le livre, s'il a des chapitres écrits.
   * Un appel au modèle, mémorisé : une seconde suite créée sans que le livre
   * ait bougé le réutilise. Null sans livre ou en cas d'échec — le
   * récapitulatif retombe alors sur le résumé et les actes.
   */
  private async bookRecap(meta: SessionMeta): Promise<string | null> {
    const written = (await this.chapterRows(meta)).filter((c) => c.text_md?.trim());
    if (written.length === 0 || !this.env.ANTHROPIC_API_KEY) return null;
    const total = await this.storedTurnCount();
    const lastEnd = written.at(-1)!.turn_end;
    const signature = `${written.map((c) => `${c.chapter_index}:${c.written_at}`).join(",")}|${total}`;
    const cached = await this.ctx.storage.get<{ signature: string; text: string }>("sequel_recap");
    if (cached?.signature === signature) return cached.text;

    const offset = await this.chapterOffset(meta);
    const loose = (await this.bookEntries({ start: lastEnd, end: total }))
      .map((e) => `${e.role === "user" ? "JOUEUR" : "MJ"} : ${e.text}`)
      .join("\n\n");
    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await client.messages.create(
        {
          model: NARRATION_MODEL,
          output_config: { effort: SIDE_EFFORT },
          max_tokens: MAX_RECAP_TOKENS,
          messages: [
            {
              role: "user",
              content: buildBookRecapMessage({
                bibleTitle: meta.bibleTitle,
                characterName: meta.characterName,
                chapters: written.map((c) => ({
                  number: offset + c.chapter_index + 1,
                  title: c.title,
                  text: c.text_md!,
                })),
                looseTurns: loose || null,
              }),
            },
          ],
        },
        { maxRetries: 1 },
      );
      this.logUsage("précédemment", meta.sessionId, response.usage);
      if (response.stop_reason === "refusal") return null;
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
      if (!text) return null;
      await this.ctx.storage.put("sequel_recap", { signature, text });
      return text;
    } catch (err) {
      console.error(`[game-session] précédemment ${meta.sessionId} :`, err);
      return null;
    }
  }

  private async sequelSource(meta: SessionMeta): Promise<Response> {
    const state = await this.loadState(meta);
    const journal = readJournal(await this.ctx.storage.get("journal"));
    const row = await this.env.DB.prepare(`SELECT summary_md FROM game_sessions WHERE id = ?`)
      .bind(meta.sessionId)
      .first<{ summary_md: string | null }>();
    const last = (await this.listAllTurns(undefined, 4)).filter((t) => t.role === "assistant").at(-1);
    const previously = buildPreviously({
      bibleTitle: meta.bibleTitle,
      characterName: meta.characterName,
      trame: await this.liveTrame(meta),
      summaryMd: row?.summary_md ?? null,
      bookRecap: await this.bookRecap(meta),
      acts: await this.closedActs(),
      facts: state.facts,
      journal,
      lastNarration: last ? stripGmTags(last.model_text ?? last.text) : null,
    });
    // Le sac et les quêtes ouvertes passent dans la suite ; les lieux et les
    // rencontres repartent de zéro (ils se rempliront en jouant).
    const carryJournal: Journal = {
      places: [],
      people: [],
      quests: journal.quests
        .filter((q) => q.status === "active")
        .map((q) => ({ ...q, first_turn: 0, updated_turn: 0 })),
      items: journal.items.map((i) => ({ ...i, first_turn: 0 })),
      seeded: journal.seeded || journal.items.length > 0,
    };
    return json({
      previously,
      carry_journal: carryJournal,
      episode: (meta.episode ?? 1) + 1,
      trame: await this.liveTrame(meta),
      status: meta.status,
    });
  }

  /**
   * Tour par tour : qui aura la main après ce tour. Le MJ ne le savait pas,
   * et donnait des options à quelqu'un qui ne pourrait pas jouer.
   */
  private async turnOrderContext(meta: SessionMeta): Promise<string | undefined> {
    if ((meta.mode ?? "solo") !== "table") return undefined;
    const mode = await this.turnMode();
    const keys = mode.keys ?? [];
    if (mode.value !== "sequential" || keys.length === 0) return undefined;
    const seated = await this.seatedRoster(meta);
    const label = (k: string) => {
      const r = seated.find((s) => s.key === k);
      return r ? seatLabel(r.seat, r.name) : null;
    };
    const index = (await this.ctx.storage.get<number>("turn_order_index")) ?? 0;
    const tenu = Boolean(await this.ctx.storage.get<boolean>("turn_order_hold"));
    const suivant = label(keys[(tenu ? index : index + 1) % keys.length]);
    const ordre = keys.map(label).filter(Boolean).join(", ");
    return `Régime : tour par tour (ordre : ${ordre}).${suivant ? ` Après ce tour, la main est à ${suivant} : les options sont pour lui seul.` : ""} Garde ce régime tant que l'ordre compte (combat, poursuite, joute verbale) ; dès qu'il ne compte plus, repasse en simultaneous.`;
  }

  /** Entrées du codex de l'univers ; vide si l'univers n'en a pas. */
  private async ensureCodex(bibleId: string): Promise<CodexEntry[]> {
    // Relu au plus toutes les minutes : une fiche corrigée pendant la partie
    // (un pouvoir ajusté, une image décrite) arrive au MJ sans attendre que
    // le DO s'endorme.
    if (this.codexCache !== null && Date.now() - this.codexLoadedAt > CODEX_TTL_MS) this.codexCache = null;
    if (this.codexCache === null) {
      this.codexLoadedAt = Date.now();
      try {
        this.codexCache = (await listEntries(this.env.DB, bibleId)).map(toCodexEntry);
      } catch (err) {
        // Le codex enrichit le contexte, il ne doit jamais bloquer un tour.
        console.error(`[game-session] codex illisible ${bibleId} :`, err);
        this.codexCache = [];
      }
    }
    return this.codexCache;
  }

  /** Canon Markdown de la bible, relu depuis D1 au premier besoin. */
  private async ensureCanon(bibleId: string): Promise<string> {
    if (this.canonCache === null) {
      const row = await this.env.DB.prepare(
        `SELECT canon_md FROM bibles WHERE id = ?`,
      )
        .bind(bibleId)
        .first<{ canon_md: string | null }>();
      this.canonCache = row?.canon_md ?? "";
    }
    return this.canonCache;
  }

  // ── Zones floues de la mise en place (§4) ────────────────────────────────

  /**
   * Choisit les lacunes à soumettre à l'auteur avant la scène 1. Les scores
   * d'axe disent ce qui manque à la BIBLE ; ils ne disent pas ce que CETTE
   * partie va croiser. Un appel court note donc chaque lacune à la lumière du
   * personnage, du fil rouge et du format, et seules celles au-dessus du seuil
   * sont posées — quitte à n'en poser qu'une, ou aucune.
   *
   * Les lacunes écartées ne sont pas perdues : elles restent dans gaps_json et
   * visibles dans l'éditeur de bible ; elles ne sont simplement pas posées ici.
   */
  private async pickSetupGaps(
    meta: SessionMeta,
    openGaps: RichnessGap[],
  ): Promise<RichnessGap[]> {
    if (!meta.scores || openGaps.length === 0) return [];
    const candidates = openGaps.slice(0, MAX_SCORED_GAPS);
    const context = {
      characterName: meta.characterName,
      characterSheet: meta.characterSheet,
      trame: meta.trame,
      format: meta.format,
    };

    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await client.messages.create({
        model: SETUP_RELEVANCE_MODEL,
        max_tokens: MAX_RELEVANCE_TOKENS,
        system: RELEVANCE_SYSTEM_PROMPT,
        output_config: {
          effort: SETUP_RELEVANCE_EFFORT,
          format: { type: "json_schema", schema: RELEVANCE_OUTPUT_SCHEMA },
        },
        messages: [
          { role: "user", content: buildRelevanceMessage(candidates, context) },
        ],
      });
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      const verdict = parseRelevance(JSON.parse(text), candidates);
      // Le tri se juge sur pièce : notes et raisons, pour l'auteur et pour nous.
      console.log(`[game-session] zones floues ${meta.sessionId} :`, {
        notes: verdict.scored.map((s) => `${s.relevance} ${s.gap.axis} — ${s.why}`),
        ad_hoc: Boolean(verdict.adHoc),
      });
      return selectRelevantGaps(verdict);
    } catch (err) {
      // Repli hors ligne : le tri par mots-clés, qui ne rend que les lacunes
      // que le contexte touche vraiment (souvent aucune) — jamais un lot de
      // questions hors sujet parce que le scoring n'a pas répondu.
      console.error(`[game-session] pertinence des lacunes ${meta.sessionId} :`, err);
      return selectSetupGaps(meta.scores, candidates, setupContext(meta));
    }
  }

  // ── Fiche lore (§7) : un seul chemin, toujours rédigé par l'IA ────────────
  //
  // Canon riche, canon pauvre ou pur terme inventé en session : même appel de
  // résumé, jamais d'extrait de bible brut ni de texte de repli générique. Le
  // résultat est caché par session ; la signature des sources sert de clé de
  // fraîcheur — si de nouveaux tours ont développé le terme, on régénère.

  private async lore(meta: SessionMeta, url: URL): Promise<Response> {
    const term = (url.searchParams.get("term") ?? "").trim().slice(0, 120);
    if (!term) return json({ error: "missing_term" }, 400);
    const kind = normalizeKind(url.searchParams.get("kind"));

    const canon = await this.ensureCanon(meta.bibleId);
    const inventions =
      (await this.ctx.storage.get<Invention[]>("inventions")) ?? [];
    // Volontairement NON borné à l'acte : un terme établi il y a deux actes
    // garde ses sources, sinon sa fiche s'appauvrit à chaque clôture — soit
    // l'inverse de ce que les actes devaient apporter.
    const narration = (await this.listAllTurns(undefined, CONTEXT_MESSAGES))
      .filter((t) => t.role === "assistant")
      .map((t) => stripGmTags(t.text).trim());
    const sources = collectLoreSources(canon, inventions, narration, term);
    const signature = loreSignature(sources);

    // Les fiches vivent dans le stockage du DO : elles partent avec la
    // session, sans TTL ni purge à orchestrer.
    const key = loreStorageKey(term);
    const cached = await this.ctx.storage.get<LoreCacheEntry>(key);
    if (
      cached &&
      typeof cached === "object" &&
      cached.signature === signature &&
      cached.fiche?.kind === kind
    ) {
      return json(cached.fiche);
    }

    let generated: string;
    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await client.messages.create({
        model: LORE_MODEL,
        max_tokens: MAX_LORE_TOKENS,
        output_config: { effort: SIDE_EFFORT },
        system: LORE_SYSTEM_PROMPT,
        messages: [
          {
            role: "user",
            content: buildLoreUserMessage({
              term,
              kind,
              sources,
              bibleTitle: meta.bibleTitle,
              characterName: meta.characterName,
            }),
          },
        ],
      });
      generated = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
    } catch (err) {
      console.error(`[game-session] fiche lore ${meta.sessionId} :`, err);
      return json({ error: "lore_unavailable" }, 503);
    }

    const fiche = {
      ...buildFiche(term, kind, sources, generated),
      bible_id: meta.bibleId,
    };
    if (!fiche.definition) return json({ error: "lore_unavailable" }, 503);

    // Best-effort : un échec de cache ne doit pas priver le joueur de la fiche.
    try {
      await this.ctx.storage.put(key, { signature, fiche } satisfies LoreCacheEntry);
    } catch (err) {
      console.error(`[game-session] cache lore ${meta.sessionId} :`, err);
    }
    return json(fiche);
  }

  // ── Livre de la partie (chapitres romancés) ───────────────────────────
  //
  // Le chapitre est éditorial, l'acte est technique : on découpe le récit
  // où l'histoire le demande, et on peut le redécouper après coup sans
  // toucher à la mémoire du MJ. Les tours d'origine (jamais purgés) font foi.

  private async chapterRows(meta: SessionMeta): Promise<ChapterRow[]> {
    const { results } = await this.env.DB.prepare(
      `SELECT chapter_index, title, turn_start, turn_end, text_md, written_at
       FROM session_chapters WHERE session_id = ? ORDER BY chapter_index`,
    )
      .bind(meta.sessionId)
      .all<ChapterRow>();
    return results;
  }

  private async storedTurnCount(): Promise<number> {
    return (await this.ctx.storage.get<number>("turn_count_stored")) ?? 0;
  }

  /** Entrées de l'historique, numérotées, telles que le livre les relit. */
  private async bookEntries(range?: {
    start: number;
    end: number;
  }): Promise<BookEntry[]> {
    const map = await this.ctx.storage.list<StoredTurn>({
      prefix: "turn:",
      ...(range
        ? { start: turnKey(range.start), end: turnKey(range.end) }
        : {}),
    });
    const entries: BookEntry[] = [];
    for (const [key, turn] of map) {
      const text = stripGmTags(
        turn.role === "assistant" ? (turn.model_text ?? turn.text) : turn.text,
      ).trim();
      if (!text) continue;
      entries.push({
        index: Number(key.slice("turn:".length)),
        role: turn.role,
        text,
      });
    }
    return entries;
  }

  private async book(meta: SessionMeta): Promise<Response> {
    const chapters = await this.chapterRows(meta);
    const total = await this.storedTurnCount();
    const openStart = chapters.at(-1)?.turn_end ?? 0;
    // Saga : le tome d'avant, celui d'après, et la numérotation continue.
    const saga = await loadSaga(this.env.DB, meta.sessionId);
    return json({ chapters, total, open_start: openStart, saga });
  }

  /** Chapitres des épisodes précédents : une suite numérote à leur suite. */
  private async chapterOffset(meta: SessionMeta): Promise<number> {
    if (!meta.sequelOf) return 0;
    return (await loadSaga(this.env.DB, meta.sessionId)).chapter_offset;
  }

  private async bookTranscript(url: URL): Promise<Response> {
    const total = await this.storedTurnCount();
    const start = Math.max(0, Number(url.searchParams.get("start") ?? 0) || 0);
    const endParam = url.searchParams.get("end");
    const end = Math.min(total, endParam ? Number(endParam) || total : total);
    return json({ total, entries: await this.bookEntries({ start, end }) });
  }

  /** Clôt un chapitre : de la fin du précédent jusqu'à `turn_end` (ou maintenant). */
  private async cutChapter(meta: SessionMeta, body: unknown): Promise<Response> {
    const input = (body ?? {}) as { title?: unknown; turn_end?: unknown };
    const chapters = await this.chapterRows(meta);
    const total = await this.storedTurnCount();
    const start = chapters.at(-1)?.turn_end ?? 0;
    const end = input.turn_end === undefined ? total : Number(input.turn_end);
    if (!Number.isInteger(end) || end <= start || end > total) {
      return json({ error: "invalid_cut" }, 400);
    }
    const title =
      cleanTitle(input.title) ??
      `Chapitre ${(await this.chapterOffset(meta)) + chapters.length + 1}`;
    const now = Date.now();
    await this.env.DB.prepare(
      `INSERT INTO session_chapters
         (session_id, chapter_index, title, turn_start, turn_end, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(meta.sessionId, chapters.length, title, start, end, now, now)
      .run();
    return await this.book(meta);
  }

  /**
   * Redécoupe complet : la liste donnée remplace tous les chapitres. Un
   * chapitre dont les bornes n'ont pas bougé garde son texte (et son titre
   * s'il n'en reçoit pas) : redécouper la fin ne réécrit pas le début.
   */
  private async recutChapters(meta: SessionMeta, body: unknown): Promise<Response> {
    const input = (body ?? {}) as { chapters?: unknown };
    if (!Array.isArray(input.chapters) || input.chapters.length > 500) {
      return json({ error: "invalid_cuts" }, 400);
    }
    const total = await this.storedTurnCount();
    const old = new Map(
      (await this.chapterRows(meta)).map((c) => [`${c.turn_start}-${c.turn_end}`, c]),
    );
    const now = Date.now();
    const statements: D1PreparedStatement[] = [
      this.env.DB.prepare(`DELETE FROM session_chapters WHERE session_id = ?`).bind(
        meta.sessionId,
      ),
    ];
    let start = 0;
    const offset = await this.chapterOffset(meta);
    for (const [i, raw] of (input.chapters as unknown[]).entries()) {
      const cut = (raw ?? {}) as { turn_end?: unknown; title?: unknown };
      const end = Number(cut.turn_end);
      if (!Number.isInteger(end) || end <= start || end > total) {
        return json({ error: "invalid_cuts" }, 400);
      }
      const kept = old.get(`${start}-${end}`);
      const title = cleanTitle(cut.title) ?? kept?.title ?? `Chapitre ${offset + i + 1}`;
      statements.push(
        this.env.DB.prepare(
          `INSERT INTO session_chapters
             (session_id, chapter_index, title, turn_start, turn_end, text_md,
              written_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          meta.sessionId,
          i,
          title,
          start,
          end,
          kept?.text_md ?? null,
          kept?.written_at ?? null,
          now,
          now,
        ),
      );
      start = end;
    }
    await this.env.DB.batch(statements);
    return await this.book(meta);
  }

  /** Retouche à la main : titre et/ou texte d'un chapitre. */
  private async editChapter(
    meta: SessionMeta,
    url: URL,
    body: unknown,
  ): Promise<Response> {
    const index = Number(url.searchParams.get("index"));
    const input = (body ?? {}) as { title?: unknown; text_md?: unknown };
    const title = input.title === undefined ? undefined : cleanTitle(input.title);
    if (title === null) return json({ error: "invalid_title" }, 400);
    const text =
      input.text_md === undefined
        ? undefined
        : typeof input.text_md === "string" && input.text_md.length <= 400_000
          ? input.text_md.trim() || null
          : false;
    if (text === false) return json({ error: "invalid_text" }, 400);

    const result = await this.env.DB.prepare(
      `UPDATE session_chapters
       SET title = COALESCE(?, title),
           text_md = CASE WHEN ? THEN ? ELSE text_md END,
           written_at = CASE WHEN ? THEN ? ELSE written_at END,
           updated_at = ?
       WHERE session_id = ? AND chapter_index = ?`,
    )
      .bind(
        title ?? null,
        text !== undefined ? 1 : 0,
        text ?? null,
        text !== undefined ? 1 : 0,
        text ? Date.now() : null,
        Date.now(),
        meta.sessionId,
        index,
      )
      .run();
    if (!result.meta.changes) return json({ error: "chapter_not_found" }, 404);
    return await this.book(meta);
  }

  /**
   * Écrit (ou réécrit, ?force=1) un chapitre en roman, en flux SSE : `text`
   * au fil de l'eau, puis `done` avec le chapitre enregistré, ou `error`.
   * La génération va au bout même si le lecteur ferme la page : le texte est
   * enregistré, il le retrouvera.
   */
  private async writeChapter(meta: SessionMeta, url: URL): Promise<Response> {
    const index = Number(url.searchParams.get("index"));
    const force = url.searchParams.get("force") === "1";
    const chapters = await this.chapterRows(meta);
    const chapter = chapters.find((c) => c.chapter_index === index);
    if (!chapter) return json({ error: "chapter_not_found" }, 404);
    if (chapter.text_md && !force) {
      return json({ chapter, generated: false });
    }
    if (!this.env.ANTHROPIC_API_KEY) {
      return json({ error: "narrator_not_configured" }, 503);
    }
    if (this.chapterInFlight.has(index)) {
      return json({ error: "chapter_in_progress" }, 409);
    }
    const entries = await this.bookEntries({
      start: chapter.turn_start,
      end: chapter.turn_end,
    });
    if (entries.length === 0) return json({ error: "chapter_empty" }, 409);

    const previous = chapters.find((c) => c.chapter_index === index - 1);
    // Premier chapitre d'une suite : il enchaîne sur la fin du tome précédent.
    const previousText =
      previous?.text_md ??
      (index === 0 && meta.sequelOf ? await previousEpisodeTail(this.env.DB, meta.sequelOf) : null);
    const content = buildChapterMessage({
      number: (await this.chapterOffset(meta)) + index + 1,
      title: chapter.title,
      characterName: meta.characterName,
      entries,
      previousTail: previousText ? tailOf(previousText, 1500) : null,
    });

    const { readable, writable } = new TransformStream();
    this.chapterInFlight.add(index);
    const running = this.pumpChapter(writable, meta, chapter, content).finally(() =>
      this.chapterInFlight.delete(index),
    );
    this.ctx.waitUntil(running);
    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      },
    });
  }

  private async pumpChapter(
    writable: WritableStream,
    meta: SessionMeta,
    chapter: ChapterRow,
    content: string,
  ): Promise<void> {
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    // Le lecteur peut partir : on écrit alors dans le vide, sans s'arrêter.
    let gone = false;
    const write = async (chunk: string) => {
      if (gone) return;
      try {
        await writer.write(encoder.encode(chunk));
      } catch {
        gone = true;
      }
    };
    const send = (event: string, data: unknown) =>
      write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const heartbeat = setInterval(() => {
      void write(`: le romancier écrit\n\n`);
    }, FIRST_TOKEN_HEARTBEAT_MS);

    try {
      await write(`: le romancier écrit\n\n`);
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY! });
      const stream = await retryOnGrammar(async () => client.messages.create({
        model: NARRATION_MODEL,
        output_config: NARRATION_OUTPUT,
        max_tokens: MAX_CHAPTER_TOKENS,
        system: await this.systemBlocks(meta),
        // Mêmes outils que la narration : le préfixe en cache (outils puis
        // prompt système, canon compris) est relu au lieu d'être repayé.
        tools: [sceneTool()],
        tool_choice: { type: "none" },
        messages: [{ role: "user", content }],
        stream: true,
      }));
      let raw = "";
      let stopReason: string | null = null;
      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          raw += event.delta.text;
          await send("text", { text: event.delta.text });
        } else if (event.type === "message_start") {
          this.logUsage("chapitre", meta.sessionId, event.message.usage);
        } else if (event.type === "message_delta") {
          stopReason = event.delta.stop_reason;
          console.log(
            `[game-session] fin de chapitre ${meta.sessionId} :`,
            JSON.stringify({ stop_reason: stopReason, output: event.usage.output_tokens }),
          );
        }
      }
      const text = stripGmTags(raw).trim();
      if (!text) throw new Error(`empty_chapter (${stopReason})`);

      const now = Date.now();
      await this.env.DB.prepare(
        `UPDATE session_chapters SET text_md = ?, written_at = ?, updated_at = ?
         WHERE session_id = ? AND chapter_index = ?
           AND turn_start = ? AND turn_end = ?`,
      )
        .bind(
          text,
          now,
          now,
          meta.sessionId,
          chapter.chapter_index,
          chapter.turn_start,
          chapter.turn_end,
        )
        .run();
      await send("done", {
        chapter: { ...chapter, text_md: text, written_at: now },
        truncated: stopReason === "max_tokens",
      });
    } catch (err) {
      console.error(`[game-session] chapitre ${meta.sessionId} :`, err);
      await send("error", { error: "chapter_failed" });
    } finally {
      clearInterval(heartbeat);
      if (!gone) await writer.close().catch(() => {});
    }
  }

  /**
   * Le MJ propose un découpage de la partie ouverte (tout l'historique, pour
   * une partie jouée avant le livre). Rien n'est enregistré : le joueur
   * relit, ajuste, puis valide via /book/cuts.
   */
  private async proposeChapters(meta: SessionMeta): Promise<Response> {
    if (!this.env.ANTHROPIC_API_KEY) {
      return json({ error: "narrator_not_configured" }, 503);
    }
    const chapters = await this.chapterRows(meta);
    const total = await this.storedTurnCount();
    const from = chapters.at(-1)?.turn_end ?? 0;
    const entries = await this.bookEntries({ start: from, end: total });
    if (entries.length === 0) return json({ from, chapters: [] });

    let plan: Array<{ end_after: number; title: string }>;
    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY });
      const response = await retryOnGrammar(async () => client.messages.create({
        model: NARRATION_MODEL,
        output_config: {
          ...NARRATION_OUTPUT,
          format: { type: "json_schema", schema: CHAPTER_PLAN_SCHEMA },
        },
        max_tokens: 8000,
        system: await this.systemBlocks(meta),
        tools: [sceneTool()],
        tool_choice: { type: "none" },
        messages: [
          {
            role: "user",
            content: buildChapterPlanMessage({ entries, firstIndex: entries[0].index }),
          },
        ],
      }));
      this.logUsage("plan du livre", meta.sessionId, response.usage);
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      plan = (JSON.parse(text) as { chapters: typeof plan }).chapters;
    } catch (err) {
      console.error(`[game-session] plan du livre ${meta.sessionId} :`, err);
      return json({ error: "plan_failed" }, 502);
    }

    const first = (await this.chapterOffset(meta)) + chapters.length + 1;
    return json({ from, chapters: normalizePlan(plan, entries, from, total, first) });
  }

  /**
   * Prompt système stable de la session, en bloc unique marqué pour le prompt
   * caching : identique à l'octet près d'un tour à l'autre, il n'est facturé
   * plein tarif qu'une fois (puis ~0,1× en relecture).
   */
  private async systemBlocks(
    meta: SessionMeta,
  ): Promise<Anthropic.TextBlockParam[]> {
    const canon = await this.ensureCanon(meta.bibleId);
    return [
      {
        type: "text",
        text: buildSystemPrompt({
          bibleTitle: meta.bibleTitle,
          // Fixé à l'init et jamais recalculé : cette partie du prompt est en
          // cache ephemeral et doit rester identique à l'octet près.
          multiplayer: (meta.mode ?? "solo") === "table",
          canonMd: canon,
          codexIndex: buildCodexIndex(await this.ensureCodex(meta.bibleId)),
          scores: meta.scores,
          gaps: meta.gaps,
          authorFeedback: meta.authorFeedback ?? [],
          toneProfile: meta.toneProfile,
          moodboardAnnex: meta.moodboardAnnex ?? "",
          characterName: meta.characterName,
          characterSheet: meta.characterSheet,
          format: meta.format,
          trame: meta.trame,
          previously: meta.previously ?? null,
          episode: meta.episode ?? 1,
        }),
        cache_control: CACHE_CONTROL,
      },
    ];
  }

  /**
   * Préfixe le message du tour avec le bloc d'état volatile (Souffle, faits,
   * compétences, extraits RAG). Ce préfixe n'est jamais stocké : l'historique
   * reste stable pour le cache, et les extraits ne sont facturés qu'une fois.
   */
  private async withTurnContext(
    meta: SessionMeta,
    state: GameState,
    storedText: string,
    /** Consigne propre à ce tour (conversation…), volatile comme le contexte. */
    extra?: string,
  ): Promise<string> {
    // Le sac de départ, avant que le contexte (qui le liste) ne soit écrit.
    await this.ensureStartingItems(meta, state);
    const canon = await this.ensureCanon(meta.bibleId);
    // RAG (M6) : bible volumineuse → top-6 d'extraits re-rankés pour ce
    // tour ; null (bindings absents, index périmé, bible modeste...) → le
    // canon du prompt système (tronqué au besoin) suffit.
    const canonExcerpts = await retrieveCanonExcerpts(
      this.env,
      meta.bibleId,
      canon,
      storedText || ((await this.liveTrame(meta)) ?? meta.bibleTitle),
      {
        trame: await this.liveTrame(meta),
        names: [
          ...(meta.characterName ? [meta.characterName] : []),
          ...state.facts.slice(-5),
        ],
      },
      (p) => this.ctx.waitUntil(p),
    );
    return (
      (await this.turnContext(meta, state, canonExcerpts)) +
      "\n\n" +
      (extra ? extra + "\n\n" : "") +
      storedText
    );
  }

  /**
   * Historique de l'acte courant + nouveau message utilisateur.
   *
   * Deux points de cache, deux rôles :
   * - sur le bloc des actes clos, en tête du premier message : c'est l'ANCRE.
   *   Elle ne bouge plus de tout l'acte, donc le préfixe (système + résumés)
   *   reste identique à l'octet près d'un tour à l'autre. C'est précisément ce
   *   que la fenêtre glissante cassait : passé le 40e tour, le premier message
   *   changeait à chaque tour et tout l'historique repassait plein tarif.
   * - sur le dernier tour stocké : cache INCRÉMENTAL. L'historique de l'acte
   *   ne fait que s'allonger, chaque tour étend donc l'entrée précédente au
   *   lieu de la réécrire.
   */
  private async buildMessages(
    sentText: string,
  ): Promise<Anthropic.MessageParam[]> {
    return assembleMessages(
      await this.listTurns(CONTEXT_MESSAGES),
      buildActsBlock(await this.closedActs()),
      sentText,
      CACHE_CONTROL,
    );
  }

  /**
   * Tours de l'ACTE COURANT, les `limit` derniers. Ne remonte jamais avant
   * act_start_index : ce qui précède est représenté par les résumés d'actes,
   * pas par des tours bruts.
   */
  private async listTurns(limit: number): Promise<StoredTurn[]> {
    const start = await this.actStartIndex();
    const map = await this.ctx.storage.list<StoredTurn>({
      prefix: "turn:",
      start: turnKey(start),
      reverse: true,
      limit,
    });
    return [...map.values()].reverse();
  }

  /**
   * Historique COMPLET de la session, actes clos compris. Les tours d'un acte
   * clos ne sont pas purgés : le résumé narré (lot 7.3) est bien meilleur
   * quand il peut relire les tours d'origine.
   */
  private async listAllTurns(
    range?: { start: number; end: number },
    limit?: number,
  ): Promise<StoredTurn[]> {
    const map = await this.ctx.storage.list<StoredTurn>({
      prefix: "turn:",
      ...(range
        ? { start: turnKey(range.start), end: turnKey(range.end) }
        : {}),
      // Sans borne, on désérialiserait tout l'historique de la partie à chaque
      // appel — et les tours d'un acte clos ne sont jamais purgés. Le journal
      // et les sources de lore n'en veulent que les derniers.
      ...(limit ? { reverse: true, limit } : {}),
    });
    const turns = [...map.values()];
    return limit ? turns.reverse() : turns;
  }

  /** Borne basse de la fenêtre de contexte : premier tour de l'acte courant. */
  private async actStartIndex(): Promise<number> {
    return (await this.ctx.storage.get<number>("act_start_index")) ?? 0;
  }

  /**
   * Résumés des actes déjà clos, dans l'ordre de jeu.
   *
   * Reprise de session : si le storage du DO n'a pas (ou plus) la liste — DO
   * réveillé sur une session ouverte avant ce lot, storage réinitialisé —, D1
   * fait foi et la liste est reconstruite. Rouvrir une partie ne rejoue donc
   * jamais rien : le contexte se reconstitue depuis les résumés.
   */
  private async closedActs(): Promise<ClosedAct[]> {
    const cached = await this.ctx.storage.get<ClosedAct[]>("closed_acts");
    if (cached) return cached;

    const meta = await this.ctx.storage.get<SessionMeta>("meta");
    if (!meta) return [];
    const { results } = await this.env.DB.prepare(
      `SELECT act_index, title, context_summary_md FROM session_acts
       WHERE session_id = ? ORDER BY act_index`,
    )
      .bind(meta.sessionId)
      .all<ClosedAct>();

    await this.ctx.storage.put("closed_acts", results);
    return results;
  }

  /**
   * Coût du prompt caching, tour par tour. C'est la seule façon de PROUVER que
   * le bornage par acte fait ce qu'on en attend : cache_read élevé et stable =
   * le préfixe tient ; cache_creation qui repart à chaque tour = il a décroché.
   * À garder avant d'ajouter le multi-joueurs, qui quadruplera les tours.
   */
  // ── Administration : retour en arrière (jamais offert au joueur) ──────────

  /** Les tours de la partie, abrégés, pour choisir le point de retour. */
  private async adminTurns(): Promise<Response> {
    const map = await this.ctx.storage.list<StoredTurn>({ prefix: "turn:" });
    const turns = [...map.values()].map((t, index) => {
      const scene = t.role === "assistant" && t.scene ? normalizeScene(t.scene.input) : null;
      return {
        index,
        role: t.role,
        text: (t.role === "assistant" ? (t.model_text ?? t.text) : t.text).slice(0, 1200),
        ...(scene
          ? {
              choices: scene.choices.flatMap((g) => g.options),
              pivot: scene.pivot?.title ?? null,
              roll: scene.roll ? scene.roll.request.reason : null,
            }
          : {}),
      };
    });
    return json({
      stored: (await this.ctx.storage.get<number>("turn_count_stored")) ?? 0,
      act_start_index: await this.actStartIndex(),
      turns,
    });
  }

  /**
   * Ramène une partie solo à la fin du tour `keep` (nombre de tours stockés
   * gardés). Les tours retirés et l'état d'avant sont mis de côté dans le
   * stockage, au cas où.
   */
  private async adminRewind(meta: SessionMeta, body: unknown): Promise<Response> {
    if ((meta.mode ?? "solo") !== "solo") return json({ error: "solo_only" }, 409);
    if (meta.status !== "playing") return json({ error: "invalid_status" }, 409);
    if (await this.lockHeld()) return json({ error: "turn_locked" }, 409);
    const keep = (body as { keep?: unknown })?.keep;
    if (typeof keep !== "number") return json({ error: "invalid_keep" }, 400);
    if ((await this.actStartIndex()) > keep) return json({ error: "act_closed_after" }, 409);
    const chapter = await this.env.DB.prepare(
      `SELECT 1 FROM session_chapters WHERE session_id = ? AND turn_end > ? LIMIT 1`,
    )
      .bind(meta.sessionId, keep)
      .first();
    if (chapter) return json({ error: "chapter_after" }, 409);

    const map = await this.ctx.storage.list<StoredTurn>({ prefix: "turn:" });
    const keys = [...map.keys()];
    const turns = [...map.values()];
    const state = await this.loadState(meta);
    const journal = readJournal(await this.ctx.storage.get("journal"));
    const inventions =
      (await this.ctx.storage.get<Array<{ axis: string; content: string; turn: number }>>("inventions")) ?? [];
    let initialSkills: SkillEntry[] = [];
    if (meta.characterId) {
      const row = await this.env.DB.prepare(`SELECT skills_json FROM characters WHERE id = ?`)
        .bind(meta.characterId)
        .first<{ skills_json: string | null }>();
      try {
        initialSkills = sanitizeSkills(JSON.parse(row?.skills_json ?? "[]"));
      } catch {
        initialSkills = [];
      }
    }

    const result = rewind({
      state,
      journal,
      inventions,
      turns,
      keep,
      characterKey: stateKey(meta.characterId),
      initialSkills,
    });
    if (!result.ok) return json({ error: result.error }, 409);

    // Écran de scène : la dernière scène gardée, reliée au codex.
    const refs = result.lastScene ? resolveSceneRefs(result.lastScene, await this.ensureCodex(meta.bibleId)) : null;
    const direction = readDirection(await this.ctx.storage.get("direction"));
    direction.events = direction.events.map((e) =>
      e.delivered_turn !== null && e.delivered_turn > result.turn ? { ...e, delivered_turn: null } : e,
    );
    const lastPivot = (await this.ctx.storage.get<number>("last_pivot_turn")) ?? null;

    await this.ctx.storage.put({
      [`rewind_backup:${Date.now()}`]: {
        keep,
        removed: turns.slice(keep),
        state,
        journal,
        inventions,
      },
      state: result.state,
      journal: result.journal,
      inventions: result.inventions,
      turn_count_stored: keep,
      direction,
      ...(refs ? { scene_refs: refs } : {}),
      ...(result.lastScene
        ? {
            last_scene: {
              location: result.lastScene.location,
              present: result.lastScene.present,
              hotspots: result.lastScene.hotspots,
              choices: result.lastScene.choices,
              pivot: result.lastScene.pivot,
              refs,
              talk: null,
            },
          }
        : {}),
    });
    // L'API de stockage efface au plus 128 clés à la fois.
    const doomed = keys.slice(keep);
    for (let i = 0; i < doomed.length; i += 128) await this.ctx.storage.delete(doomed.slice(i, i + 128));
    if (lastPivot !== null && lastPivot > result.turn) await this.ctx.storage.delete("last_pivot_turn");
    await this.ctx.storage.delete("resolving_actions");
    console.log(`[game-session] retour en arrière ${meta.sessionId} : ${turns.length} → ${keep} tours stockés`);
    return json({ ok: true, stored: keep, turn: result.turn, removed: turns.length - keep });
  }

  /**
   * Dernier état d'une génération, gardé une semaine dans KV : les logs du
   * Worker ne sont pas toujours consultables, KV se lit depuis wrangler.
   * Best-effort : une trace ratée ne doit jamais faire échouer un tour.
   */
  private async traceGeneration(sessionId: string, data: Record<string, unknown>): Promise<void> {
    try {
      await this.env.CACHE.put(
        `diag:gen:${sessionId}`,
        JSON.stringify({ at: new Date().toISOString(), ...data }),
        { expirationTtl: 7 * 24 * 3600 },
      );
    } catch {
      // diagnostic seulement
    }
  }

  private logUsage(label: string, sessionId: string, usage: unknown): void {
    const u = (usage ?? {}) as Record<string, number | undefined>;
    console.log(
      `[game-session] ${label} ${sessionId} tokens :`,
      JSON.stringify({
        input: u.input_tokens ?? 0,
        cache_read: u.cache_read_input_tokens ?? 0,
        cache_creation: u.cache_creation_input_tokens ?? 0,
        output: u.output_tokens ?? 0,
      }),
    );
  }
}

/**
 * Sépare le titre d'acte de sa fiche de mémoire. Le modèle est prié de sortir
 * `# Titre` en première ligne ; s'il ne le fait pas, on garde tout le texte et
 * l'acte reste sans titre — un résumé sans titre reste parfaitement utilisable.
 */
function parseActSummary(text: string): {
  title: string | null;
  context_summary_md: string;
} {
  const match = /^#\s+(.+?)\s*(?:\n|$)/.exec(text);
  if (!match) return { title: null, context_summary_md: text };
  return {
    title: match[1].trim().slice(0, 120),
    context_summary_md: text.slice(match[0].length).trim(),
  };
}

/** MP3 servi au joueur ; cache privé long, l'objet R2 ne change jamais. */
function audioResponse(body: ReadableStream | ArrayBuffer | null): Response {
  return new Response(body, {
    headers: {
      "content-type": "audio/mpeg",
      "cache-control": "private, max-age=86400",
    },
  });
}

function safeParse(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
