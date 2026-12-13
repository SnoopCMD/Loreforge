// Accès API du nouveau front. Même origine que le Worker (cookie lf_session
// httpOnly) ; en dev, Vite proxifie /api vers wrangler.

export interface User {
  id: string;
  email: string;
  display_name: string | null;
}

export type BibleStatus = "draft" | "analyzing" | "analyzed" | "ready" | string;

export interface RichnessSummary {
  global: number;
  scores: Record<"cosmology" | "characters" | "plots" | "tone" | "geography", number>;
}

export interface BibleCard {
  id: string;
  title: string;
  source_type: string;
  status: BibleStatus;
  created_at: number;
  updated_at: number;
  cover_url: string | null;
  richness: RichnessSummary | null;
}

export interface SessionCard {
  id: string;
  bible_id: string;
  bible_title: string;
  character_name: string | null;
  format: string;
  trame: string | null;
  status: "lobby" | "setup" | "playing" | "finished" | string;
  mode: string | null;
  role: "host" | "player" | string;
  created_at: number;
  finished_at: number | null;
}

/** Erreur API lisible : `code` est la clé renvoyée par le Worker. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(MESSAGES[code] ?? "Une erreur est survenue. Réessayez dans un instant.");
  }
}

const MESSAGES: Record<string, string> = {
  invalid_email: "Cette adresse email ne semble pas valide.",
  invalid_password: "Le mot de passe doit faire au moins 8 caractères.",
  invalid_credentials: "Email ou mot de passe incorrect.",
  email_taken: "Un compte existe déjà avec cet email. Connectez-vous plutôt.",
  email_send_failed: "L'email n'a pas pu partir. Réessayez, ou utilisez un mot de passe.",
  invalid_title: "Le titre ne peut pas être vide.",
  missing_file: "Choisissez un fichier à importer.",
  file_too_large: "Ce fichier est trop volumineux.",
  missing_markdown: "Collez le texte de votre bible.",
  empty_markdown: "Le document semble vide.",
  invalid_zip: "Cette archive ZIP est illisible.",
  zip_without_markdown: "Aucun fichier Markdown ou texte dans cette archive.",
  invalid_pdf: "Ce PDF est illisible.",
  pdf_without_text: "Ce PDF ne contient pas de texte (scan ?).",
  invalid_docx: "Ce document Word est illisible.",
  docx_without_text: "Ce document Word ne contient pas de texte.",
  network: "Connexion impossible. Vérifiez votre réseau.",
  invalid_kind: "Type d'entrée inconnu.",
  invalid_name: "Le nom ne peut pas être vide.",
  too_many_entries: "Le codex a atteint sa taille maximale.",
  entry_not_found: "Cette entrée n'existe plus.",
  link_exists: "Ce lien existe déjà.",
  invalid_link: "Choisissez une autre entrée à relier.",
  unsupported_type: "Image non prise en charge (PNG, JPEG, GIF ou WebP).",
  image_too_large: "Image trop lourde (5 Mo maximum).",
  ai_unavailable: "L'IA n'est pas disponible sur ce serveur.",
  no_locations: "Ce codex n'a pas encore de lieu validé à placer sur une carte.",
  layout_failed: "Le cartographe n'a pas pu lire vos lieux. Réessayez.",
  paint_failed: "Le peintre n'a pas pu repeindre la carte. Réessayez.",
  image_quota: "Limite d'images générées atteinte pour aujourd'hui (30). Revenez demain.",
  image_failed: "L'image n'a pas pu être générée. Réessayez.",
  invalid_style: "Ce style visuel est trop long.",
  empty_bible: "La bible est vide : écrivez ou importez du texte d'abord.",
  ai_key_invalid: "Clé IA invalide : le serveur doit recevoir une nouvelle clé Anthropic.",
  extraction_failed: "L'extraction a échoué. Réessayez dans un instant.",
  narrator_not_configured: "Le narrateur n'est pas configuré sur ce serveur.",
  invalid_status: "La partie n'est plus dans cet état : rechargez la page.",
  roll_already_pending: "Un jet attend déjà d'être joué.",
  summary_failed: "Le résumé de fin n'a pas pu être écrit. Réessayez.",
  generation_failed: "Le narrateur s'est interrompu. Relancez votre action.",
  stream_timeout: "Le narrateur ne répond plus. Relancez votre action.",
  turn_in_progress: "Un tour est déjà en cours.",
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api" + path, { credentials: "same-origin", ...init });
  } catch {
    throw new ApiError("network", 0);
  }
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) code = body.error;
    } catch {
      /* corps non-JSON */
    }
    throw new ApiError(code, res.status);
  }
  return (await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** Utilisateur connecté, ou null (non connecté ou API injoignable). */
export async function fetchMe(): Promise<User | null> {
  try {
    return (await request<{ user: User }>("/auth/me")).user ?? null;
  } catch {
    return null;
  }
}

export const login = (email: string, password: string) =>
  request<{ ok: true }>("/auth/login", json("POST", { email, password }));

export const register = (email: string, password: string) =>
  request<{ ok: true }>("/auth/register", json("POST", { email, password }));

export const sendMagicLink = (email: string) =>
  request<{ ok: true; dev_link?: string }>("/auth/magic-link", json("POST", { email }));

export const logout = () => request<{ ok: true }>("/auth/logout", { method: "POST" });

export const listBibles = async () =>
  (await request<{ bibles: BibleCard[] }>("/bibles")).bibles;

export const listSessions = async () =>
  (await request<{ sessions: SessionCard[] }>("/sessions")).sessions;

/** Import d'un fichier (.md, .txt, .zip, .pdf, .docx). */
export function importBibleFile(file: File, title?: string) {
  const form = new FormData();
  form.append("file", file);
  if (title) form.append("title", title);
  return request<{ id: string; title: string }>("/bibles", { method: "POST", body: form });
}

/** Création depuis du Markdown collé. */
export const importBibleMarkdown = (markdown: string, title?: string) =>
  request<{ id: string; title: string }>("/bibles", json("POST", { markdown, title }));

export const renameBible = (id: string, title: string) =>
  request<{ id: string; title: string }>(`/bibles/${id}`, json("PATCH", { title }));

export const deleteBible = (id: string) =>
  request<{ ok: true }>(`/bibles/${id}`, { method: "DELETE" });

// ── Codex (R1) ─────────────────────────────────────────────────────────────

export type CodexKind = "location" | "character" | "faction" | "item" | "quest" | "concept" | "rule";

export interface CodexField {
  key: string;
  label: string;
  type: "text" | "list";
  hint: string;
}

export interface CodexKindSpec {
  kind: CodexKind;
  label: string;
  plural: string;
  fields: CodexField[];
}

export interface CodexEntry {
  id: string;
  kind: CodexKind;
  name: string;
  aliases: string[];
  summary: string;
  body_md: string;
  fields: Record<string, string | string[]>;
  image_url: string | null;
  /** Position sur la carte de l'univers, en fraction (0..1). */
  map_pos: MapPos | null;
  status: "canon" | "draft";
  source_section_id: string | null;
  completeness: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface CodexLink {
  id: string;
  from_id: string;
  to_id: string;
  relation: string;
}

export interface MapPos {
  x: number;
  y: number;
}

export type { MapLayout } from "./codex/mapgen";
import type { MapLayout } from "./codex/mapgen";

export interface WorldMap {
  image_url: string;
}

export interface Codex {
  kinds: CodexKindSpec[];
  entries: CodexEntry[];
  links: CodexLink[];
  map: WorldMap | null;
  /** Style visuel de l'univers (R5) : repris par toutes les images générées. */
  art_style: string | null;
}

export type CodexEntryInput = Partial<
  Pick<CodexEntry, "kind" | "name" | "aliases" | "summary" | "body_md" | "fields" | "status" | "map_pos">
>;

export async function uploadMap(bibleId: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return (await request<{ map: WorldMap }>(`/bibles/${bibleId}/codex/map`, { method: "PUT", body: form })).map;
}

/** Générateur (R5) : le serveur place les lieux, le navigateur dessine. */
export const layoutMap = async (bibleId: string) =>
  (await request<{ layout: MapLayout }>(`/bibles/${bibleId}/codex/map/layout`, json("POST", {}))).layout;

/** Rendu peint (R5) : renvoie l'image repeinte, sans l'enregistrer. */
export async function paintMap(bibleId: string, draft: Blob, width: number, height: number): Promise<Blob> {
  const form = new FormData();
  form.append("file", new File([draft], "dessin.jpg", { type: draft.type || "image/jpeg" }));
  form.append("width", String(width));
  form.append("height", String(height));
  return requestBlob(`/bibles/${bibleId}/codex/map/paint`, { method: "POST", body: form });
}

/** Galerie (R5) : image proposée pour une fiche, sans l'enregistrer. */
export const generateEntryImage = (bibleId: string, entryId: string) =>
  requestBlob(`/bibles/${bibleId}/codex/${entryId}/image/generate`, { method: "POST" });

export const setArtStyle = async (bibleId: string, artStyle: string) =>
  (await request<{ art_style: string | null }>(`/bibles/${bibleId}/codex/style`, json("PUT", { art_style: artStyle })))
    .art_style;

/** Comme request(), pour une réponse binaire (image générée). */
async function requestBlob(path: string, init: RequestInit): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch("/api" + path, { credentials: "same-origin", ...init });
  } catch {
    throw new ApiError("network", 0);
  }
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      code = ((await res.json()) as { error?: string }).error ?? code;
    } catch {
      /* corps non-JSON */
    }
    throw new ApiError(code, res.status);
  }
  return res.blob();
}

export const setPins = async (bibleId: string, pins: Array<{ id: string; x: number | null; y: number | null }>) =>
  (await request<{ entries: CodexEntry[] }>(`/bibles/${bibleId}/codex/map/pins`, json("PUT", { pins }))).entries;

export const removeMap = (bibleId: string) =>
  request<{ map: null }>(`/bibles/${bibleId}/codex/map`, { method: "DELETE" });

export const getBible = (id: string) => request<{ id: string; title: string; status: string }>(`/bibles/${id}`);

export const getCodex = (bibleId: string) => request<Codex>(`/bibles/${bibleId}/codex`);

export const createEntry = async (bibleId: string, input: CodexEntryInput) =>
  (await request<{ entry: CodexEntry }>(`/bibles/${bibleId}/codex`, json("POST", input))).entry;

export const updateEntry = async (bibleId: string, id: string, input: CodexEntryInput) =>
  (await request<{ entry: CodexEntry }>(`/bibles/${bibleId}/codex/${id}`, json("PATCH", input))).entry;

export const deleteEntry = (bibleId: string, id: string) =>
  request<{ ok: true }>(`/bibles/${bibleId}/codex/${id}`, { method: "DELETE" });

export async function uploadEntryImage(bibleId: string, id: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return (await request<{ entry: CodexEntry }>(`/bibles/${bibleId}/codex/${id}/image`, { method: "PUT", body: form })).entry;
}

export const removeEntryImage = async (bibleId: string, id: string) =>
  (await request<{ entry: CodexEntry }>(`/bibles/${bibleId}/codex/${id}/image`, { method: "DELETE" })).entry;

export const createLink = async (bibleId: string, from_id: string, to_id: string, relation: string) =>
  (await request<{ link: CodexLink }>(`/bibles/${bibleId}/codex/links`, json("POST", { from_id, to_id, relation }))).link;

export const deleteLink = (bibleId: string, linkId: string) =>
  request<{ ok: true }>(`/bibles/${bibleId}/codex/links/${linkId}`, { method: "DELETE" });

export const extractCodex = (bibleId: string) =>
  request<{ created: number; skipped: number; entries: CodexEntry[]; links: CodexLink[] }>(
    `/bibles/${bibleId}/codex/extract`,
    { method: "POST" },
  );

export const reviewDrafts = (bibleId: string, accept: string[] | "all", reject: string[] | "all") =>
  request<{ accepted: number; rejected: number }>(`/bibles/${bibleId}/codex/review`, json("POST", { accept, reject }));

// ── Parties (R3) ───────────────────────────────────────────────────────────

export type Difficulty = "easy" | "normal" | "hard";
export type Stance = "advantage" | "neutral" | "disadvantage";
export type RollOutcome = "critical_failure" | "failure" | "success" | "critical_success";

export interface RollRequest {
  reason: string;
  difficulty: Difficulty;
  stance: Stance;
  bonus_dice: number;
  bonuses: Array<{ source: string; why: string }>;
  skills: string[];
}

export interface RolledDie {
  value: number;
  success: boolean;
  cancelled: boolean;
  kept: boolean;
}

export interface RollResult extends RollRequest {
  dice: RolledDie[];
  value: number;
  outcome: RollOutcome;
  cancelled: number;
  threshold: number;
}

export interface EntityRef {
  name: string;
  id: string | null;
  kind: CodexKind | null;
}

export interface Hotspot {
  label: string;
  kind: "talk" | "inspect" | "travel" | "use" | "other";
  target: string | null;
}

export interface ChoiceGroup {
  character: string | null;
  options: string[];
}

/** Scène courante : décor, présents, éléments cliquables, options. */
export interface SceneView {
  location: string | null;
  present: string[];
  hotspots: Hotspot[];
  choices: ChoiceGroup[];
  refs: { location: EntityRef | null; present: EntityRef[] } | null;
  /** Interlocuteurs d'une conversation en cours, à rouvrir à la reprise. */
  talk?: string[] | null;
}

export type TalkPhase = "open" | "say" | "close";

export interface SkillEntry {
  name: string;
  tier: string;
  note?: string;
}

export interface SessionState {
  session_id: string;
  status: "lobby" | "setup" | "playing" | "finished" | string;
  mode: string;
  bible_id: string;
  format: string;
  trame: string | null;
  character: { name: string; sheet: unknown } | null;
  souffle: number;
  souffle_max: number;
  facts: string[];
  skills: SkillEntry[];
  pending_roll: RollRequest | null;
  last_roll: RollResult | null;
  scene: SceneView | null;
  turn_count: number;
  act_index: number;
  acts_closed: number;
  journal?: Journal;
  log: Array<{
    role: "gm" | "player";
    text: string;
    narration?: string;
    talk?: { with: string[]; phase: TalkPhase };
  }>;
  summary_md?: string | null;
}

export interface CharacterCard {
  id: string;
  name: string;
  sheet: Record<string, unknown> | null;
  is_canon: boolean;
  mine?: boolean;
}

export type SessionFormat = "oneshot" | "mini" | "campaign";

export const listCharacters = async (bibleId: string) =>
  (await request<{ characters: CharacterCard[] }>(`/characters?bible_id=${encodeURIComponent(bibleId)}`)).characters;

export const createSession = (
  bibleId: string,
  characterId: string | null,
  format: SessionFormat,
  openingId: string | null = null,
) =>
  request<{ session_id: string; setup_questions: string[]; mode: string }>(
    "/sessions",
    json("POST", {
      bible_id: bibleId,
      character_id: characterId,
      format,
      mode: "solo",
      ...(openingId ? { opening: { entry_id: openingId } } : {}),
    }),
  );

export const getSessionState = (id: string) => request<SessionState>(`/sessions/${id}/state`);

export const getSessionPalette = async (id: string) =>
  (await request<{ palette: { name?: string; colors: Record<string, string> } | null }>(`/sessions/${id}/palette`)).palette;

export const suggestTrames = async (id: string) =>
  (await request<{ trames: string[] }>(`/sessions/${id}/trame/suggest`, json("POST", {}))).trames;

export const setTrame = (id: string, trame: string) =>
  request<{ trame: string | null; setup_questions: string[] }>(`/sessions/${id}/trame`, json("POST", { trame }));

export const rollDice = (id: string) => request<RollResult>(`/sessions/${id}/roll`, json("POST", {}));

export const finishSession = (id: string) =>
  request<{ summary_md: string }>(`/sessions/${id}/finish`, { method: "POST" });

// ── Journal de partie (R4) ──

export type QuestStatus = "active" | "done" | "failed";

export interface Journal {
  places: Array<{ name: string; id: string | null; first_turn: number; last_turn: number; visits: number }>;
  people: Array<{ name: string; id: string | null; first_turn: number; last_turn: number }>;
  quests: Array<{
    name: string;
    id: string | null;
    status: QuestStatus;
    objective: string;
    steps: string[];
    first_turn: number;
    updated_turn: number;
  }>;
  items: Array<{ name: string; id: string | null; note: string; first_turn: number; source?: "sheet" }>;
}

export const emptyJournal = (): Journal => ({ places: [], people: [], quests: [], items: [] });

export interface ActRecord {
  act_index: number;
  title: string | null;
  narrated_summary_md: string | null;
  has_audio: boolean;
  closed_at: number;
}

export const getActs = async (id: string) => (await request<{ acts: ActRecord[] }>(`/sessions/${id}/acts`)).acts;

export const narrateAct = async (id: string, index: number) =>
  (await request<{ act: ActRecord }>(`/sessions/${id}/acts/${index}/narrate`, { method: "POST" })).act;

export const actAudioUrl = (id: string, index: number) => `/api/sessions/${id}/acts/${index}/audio`;
