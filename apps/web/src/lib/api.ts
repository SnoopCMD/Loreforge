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
  /** Partie dont celle-ci est la suite, s'il y en a une. */
  sequel_of?: string | null;
}

/** Erreur API lisible : `code` est la clé renvoyée par le Worker. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    /** Corps JSON de la réponse d'erreur, quand il porte plus que le code. */
    public body?: unknown,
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
  too_many_moodboards: "Cet univers a atteint son nombre maximal de tableaux (20).",
  too_many_images: "Ce tableau est plein (60 images).",
  moodboard_not_found: "Ce tableau n'existe plus.",
  image_not_found: "Cette image n'existe plus.",
  empty_moodboard: "Ajoutez des images au tableau avant de l'analyser.",
  analyzer_not_configured: "L'analyse d'ambiance n'est pas disponible sur ce serveur.",
  analysis_failed: "L'analyse d'ambiance a échoué. Réessayez.",
  fetch_failed: "Cette adresse ne donne pas d'image.",
  invalid_url: "Adresse invalide.",
  blocked_url: "Cette adresse n'est pas autorisée.",
  zip_too_large: "Archive trop lourde.",
  no_image_in_zip: "Aucune image dans cette archive.",
  invalid_links: "Trop de fiches liées à cette image.",
  invalid_palette: "Cette palette est invalide.",
  already_decided: "Cet élément a déjà été tranché.",
  section_conflict: "Cette section a été modifiée ailleurs entre-temps.",
  invalid_merge: "Choisissez au moins deux fiches à fusionner.",
  edits_quota: "Quarante relectures par jour au plus : réessayez demain.",
  edits_failed: "La relecture a échoué. Réessayez.",
  edits_stale: "Un passage visé n'est plus dans le texte (la section a changé, ou une modification décochée le préparait) : relancez la relecture.",
  invalid_finding: "Ce constat ne peut pas être corrigé.",
  invalid_edits: "Aucune modification à appliquer.",
  reorg_quota: "Cinq réorganisations par jour au plus : réessayez demain.",
  reorg_failed: "Le plan n'a pas pu être préparé. Réessayez dans un instant.",
  reorg_stale: "La bible a changé depuis ce plan : préparez-en un nouveau.",
  reorg_unsafe: "Ce plan perdrait du texte : rien n'a été modifié.",
  reorg_ai_not_configured: "La réorganisation n'est pas disponible sur ce serveur.",
  no_backup: "Aucune ancienne organisation à restaurer.",
  dossier_conflict: "Ce passage a changé entre-temps dans la bible : le dossier a été rechargé, reprenez votre modification.",
  invalid_passage: "Le texte du dossier est vide ou trop long.",
  section_not_found: "Cette section de la bible n'existe plus.",
  writing_failed: "La réponse s'est interrompue. Réessayez.",
  not_configured: "Le service d'IA n'est pas configuré sur ce serveur.",
  too_many_sessions: "Cet univers a atteint son nombre maximal de sessions d'écriture (50).",
  session_full: "Cette session est pleine : ouvrez-en une nouvelle.",
  empty_session: "La session est vide : écrivez d'abord quelques idées.",
  integration_failed: "La relecture de la session a échoué. Réessayez.",
  invalid_entries: "Rien à ajouter : chaque bloc doit avoir un texte.",
  overview_quota: "Limite atteinte : 10 vues d'ensemble par jour.",
  overview_failed: "La vue d'ensemble n'a pas pu être rédigée. Réessayez.",
  empty_universe: "L'univers est encore vide : ajoutez du texte ou des fiches d'abord.",
  character_ai_not_configured: "La création assistée n'est pas disponible pour le moment.",
  quiz_failed: "Le questionnaire n'a pas pu être composé. Réessayez.",
  quick_character_failed: "Le personnage n'a pas pu être écrit. Réessayez.",
  suggest_failed: "Pas de proposition pour ce champ, réessayez.",
  validate_failed: "La relecture de la fiche a échoué.",
  empty_bible: "La bible est vide : écrivez ou importez du texte d'abord.",
  ai_key_invalid: "Clé IA invalide : le serveur doit recevoir une nouvelle clé Anthropic.",
  extraction_failed: "L'extraction a échoué. Réessayez dans un instant.",
  narrator_not_configured: "Le narrateur n'est pas configuré sur ce serveur.",
  invalid_status: "La partie n'est plus dans cet état : rechargez la page.",
  roll_already_pending: "Un jet attend déjà d'être joué.",
  not_your_turn: "Ce n'est pas encore votre tour.",
  character_required: "Choisissez d'abord votre personnage.",
  turn_locked: "Le narrateur est déjà en train de raconter.",
  no_pending_action: "Aucune action en attente.",
  summary_failed: "Le résumé de fin n'a pas pu être écrit. Réessayez.",
  generation_failed: "Le narrateur s'est interrompu. Relancez votre action.",
  stream_timeout: "Le narrateur ne répond plus. Relancez votre action.",
  turn_in_progress: "Un tour est déjà en cours.",
  chapter_in_progress: "Ce chapitre est déjà en cours d'écriture.",
  chapter_empty: "Ce chapitre ne contient aucun échange.",
  invalid_cut: "Ce découpage ne tient pas : rien de nouveau à mettre dans un chapitre.",
  invalid_cuts: "Ce découpage ne tient pas : les chapitres doivent se suivre.",
  plan_failed: "Le MJ n'a pas pu proposer de découpage. Réessayez.",
  chapter_failed: "L'écriture du chapitre s'est interrompue. Réessayez.",
  too_many_events: "Trois événements attendent déjà : laissez le MJ les amener avant d'en ajouter.",
  invalid_event: "Décrivez l'événement en quelques mots.",
  event_not_found: "Le MJ a déjà reçu cet événement : il ne peut plus être retiré.",
  sequel_source_not_found: "Cette partie est introuvable, ou vous n'en êtes pas l'hôte.",
  sequel_source_unavailable: "La partie d'origine est injoignable. Réessayez dans un instant.",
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
    let body: { error?: string } | undefined;
    try {
      body = (await res.json()) as { error?: string };
      if (body.error) code = body.error;
    } catch {
      /* corps non-JSON */
    }
    throw new ApiError(code, res.status, body);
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
  /** Thème de l'univers (R5) : palette adoptée depuis un tableau analysé. */
  theme: Palette | null;
}

// ── Galerie de références (tableaux d'ambiance) ──

export type PaletteKey = "void" | "nebula" | "arcane" | "spirit" | "ember" | "parchment" | "parchment_dim" | "line";
export interface Palette {
  name: string;
  mood: string;
  colors: Record<PaletteKey, string>;
}
export interface MoodboardImage {
  id: string;
  url: string;
  caption: string | null;
  source_url: string | null;
  entry_ids: string[];
  content_type: string;
  size_bytes: number;
  sort_order: number;
  created_at: number;
}
export interface Moodboard {
  id: string;
  title: string;
  note: string | null;
  analysis_md: string | null;
  palettes: Palette[];
  analyzed_at: number | null;
  updated_at: number;
  images: MoodboardImage[];
}

export const listMoodboards = async (bibleId: string) =>
  (await request<{ moodboards: Moodboard[] }>(`/bibles/${bibleId}/moodboards`)).moodboards;
export const createMoodboard = (bibleId: string, title: string) =>
  request<Moodboard>(`/bibles/${bibleId}/moodboards`, json("POST", { title }));
export const updateMoodboard = (bibleId: string, id: string, patch: { title?: string; note?: string }) =>
  request<Moodboard>(`/bibles/${bibleId}/moodboards/${id}`, json("PATCH", patch));
export const deleteMoodboard = (bibleId: string, id: string) =>
  request<{ ok: true }>(`/bibles/${bibleId}/moodboards/${id}`, { method: "DELETE" });
export function addMoodboardFile(bibleId: string, id: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return request<MoodboardImage>(`/bibles/${bibleId}/moodboards/${id}/images`, { method: "POST", body: form });
}
export const addMoodboardUrl = (bibleId: string, id: string, url: string) =>
  request<MoodboardImage>(`/bibles/${bibleId}/moodboards/${id}/images`, json("POST", { url }));
export function addMoodboardZip(bibleId: string, id: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return request<{ added: number; skipped: number; over_quota: number }>(
    `/bibles/${bibleId}/moodboards/${id}/images/zip`,
    { method: "POST", body: form },
  );
}
export const updateMoodboardImage = (
  bibleId: string,
  boardId: string,
  imageId: string,
  patch: { caption?: string; entry_ids?: string[] },
) => request<MoodboardImage>(`/bibles/${bibleId}/moodboards/${boardId}/images/${imageId}`, json("PATCH", patch));
export const deleteMoodboardImage = (bibleId: string, boardId: string, imageId: string) =>
  request<{ ok: true }>(`/bibles/${bibleId}/moodboards/${boardId}/images/${imageId}`, { method: "DELETE" });
export const analyzeMoodboard = (bibleId: string, id: string) =>
  request<{ analysis_md: string; palettes: Palette[]; analyzed_at: number }>(
    `/bibles/${bibleId}/moodboards/${id}/analyze`,
    { method: "POST" },
  );
// ── Sessions d'écriture (partenaire d'écriture de la v1) ──

export interface WritingThread {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  message_count?: number;
}
export interface WritingMessage {
  id?: string;
  role: "user" | "assistant";
  content: string;
}
export interface WritingDraft {
  section_id: string;
  title: string;
  content_md: string;
}
export interface BibleSection {
  id: string;
  title: string;
  kind: "section" | "folder";
  parent_id: string | null;
}

export const listWritingThreads = async (bibleId: string) =>
  (await request<{ sessions: WritingThread[] }>(`/bibles/${bibleId}/writing`)).sessions;
export const createWritingThread = async (bibleId: string) =>
  (await request<{ session: WritingThread }>(`/bibles/${bibleId}/writing`, json("POST", {}))).session;
export const getWritingThread = (bibleId: string, id: string) =>
  request<{ session: WritingThread; messages: WritingMessage[] }>(`/bibles/${bibleId}/writing/${id}`);
export const deleteWritingThread = (bibleId: string, id: string) =>
  request<{ ok: true }>(`/bibles/${bibleId}/writing/${id}`, { method: "DELETE" });
export const integrateWriting = (bibleId: string, id: string) =>
  request<{ summary: string; entries: WritingDraft[] }>(`/bibles/${bibleId}/writing/${id}/integrate`, json("POST", {}));
export const applyWriting = (bibleId: string, id: string, entries: WritingDraft[]) =>
  request<{ applied: number; created: number }>(`/bibles/${bibleId}/writing/${id}/apply`, json("POST", { entries }));
// ── Modifications ciblées de la bible (R5) ──
export type EditOp = "replace" | "insert_after" | "append" | "new_section";
export interface BibleEdit {
  section_id: string;
  op: EditOp;
  find: string;
  text: string;
  reason: string;
  new_title?: string;
  section_title: string;
  preview: { context_before: string; removed: string; added: string; context_after: string };
}
export type FindingKind = "integration" | "doublon" | "contradiction" | "flou" | "renvoi" | "forme" | "fiche";
/** Mise à jour (ou création) d'une fiche du codex, proposée avec un plan. */
export interface EntryUpdate {
  entry_id: string;
  kind: string;
  name: string;
  summary: string;
  fields: Array<{ key: string; value: string }>;
  aliases_add: string[];
  reason: string;
  entry_name: string;
  is_new: boolean;
  summary_old: string;
  changes: Array<{ key: string; label: string; old: string; new: string }>;
}
export interface Finding {
  kind: FindingKind;
  title: string;
  explanation: string;
  edits: BibleEdit[];
  entry_updates: EntryUpdate[];
}
export interface EditPlan {
  summary: string;
  findings: Finding[];
  dropped: number;
}
export const planIntegration = (bibleId: string, text: string, origin?: string) =>
  request<EditPlan>(`/bibles/${bibleId}/edits/integrate`, json("POST", { text, origin }));
export const planWriting = (bibleId: string, id: string, instruction = "") =>
  request<EditPlan>(`/bibles/${bibleId}/writing/${id}/plan`, json("POST", { instruction }));
export const analyzeSection = (bibleId: string, sectionId: string) =>
  request<EditPlan>(`/bibles/${bibleId}/edits/analyze`, json("POST", { section_id: sectionId }));
/** Correction d'un constat resté sans modification, avec la décision éventuelle de l'auteur. */
export const fixFinding = (
  bibleId: string,
  finding: { kind: string; title: string; explanation: string },
  instruction: string,
  sectionId?: string,
) =>
  request<EditPlan>(
    `/bibles/${bibleId}/edits/fix`,
    json("POST", { ...finding, instruction, section_id: sectionId }),
  );
export const applyBibleEdits = (bibleId: string, edits: BibleEdit[], proposalId?: string, entryEdits: EntryUpdate[] = []) =>
  request<{ ok: true; sections: BibleSectionFull[]; entries: CodexEntry[] }>(
    `/bibles/${bibleId}/edits/apply`,
    json("POST", { edits, entry_edits: entryEdits, proposal_id: proposalId }),
  );

/** Diffusé quand des fiches ont changé hors de l'atelier ouvert (plans appliqués). */
export const CODEX_CHANGED = "lf:codex-changed";

// ── Frise chronologique (R5) : lecture de la section Chronologie ──
export interface TimelineEvent {
  date: string | null;
  title: string;
  body: string;
  marker: string;
  start: number;
  end: number;
  now: boolean;
}
export interface TimelineEra {
  heading: string;
  title: string;
  date: string | null;
  level: number;
  intro: string;
  events: TimelineEvent[];
  start: number;
  end: number;
  now: boolean;
}
export interface Timeline {
  intro: string;
  events: TimelineEvent[];
  eras: TimelineEra[];
  questions: string[];
  structured: boolean;
}
export const getTimeline = (bibleId: string) =>
  request<{ section: BibleSectionFull | null; timeline: Timeline | null }>(`/bibles/${bibleId}/timeline`);
export const planTimeline = (bibleId: string, mode: "format" | "gather") =>
  request<EditPlan>(`/bibles/${bibleId}/timeline/plan`, json("POST", { mode }));

export const listSections = async (bibleId: string) =>
  (await request<{ sections: BibleSection[] }>(`/bibles/${bibleId}/sections`)).sections;

// ── Sections de la bible (onglet Bible, R5) ──

export interface BibleSectionFull extends BibleSection {
  content_md: string;
  is_base: boolean;
  axis: string | null;
  sort_order: number;
  updated_at: number;
}

export const listFullSections = async (bibleId: string) =>
  (await request<{ sections: BibleSectionFull[] }>(`/bibles/${bibleId}/sections`)).sections;
/** base_updated_at : version lue ; si la section a changé entre-temps, 409 section_conflict. */
export const updateSection = (
  bibleId: string,
  sid: string,
  body: { title?: string; content_md?: string; base_updated_at?: number },
) => request<BibleSectionFull>(`/bibles/${bibleId}/sections/${sid}`, json("PUT", body));
export const createSection = (bibleId: string, title: string) =>
  request<BibleSectionFull>(`/bibles/${bibleId}/sections`, json("POST", { title }));
export const deleteSection = (bibleId: string, sid: string) =>
  request<{ ok: true }>(`/bibles/${bibleId}/sections/${sid}`, { method: "DELETE" });
export const reorderSections = async (bibleId: string, order: string[]) =>
  (await request<{ sections: BibleSectionFull[] }>(`/bibles/${bibleId}/sections/reorder`, json("PATCH", { order }))).sections;

/**
 * Envoie un message au partenaire d'écriture et lit sa réponse en flux (SSE :
 * delta, done, error). Résout avec le titre du fil ; lève une ApiError sinon.
 */
export async function sendWritingMessage(
  bibleId: string,
  id: string,
  text: string,
  ondelta: (chunk: string) => void,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`/api/bibles/${bibleId}/writing/${id}/message`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
  } catch {
    throw new ApiError("network", 0);
  }
  if (!res.ok || !res.body) {
    let code = `http_${res.status}`;
    try {
      code = ((await res.json()) as { error?: string }).error ?? code;
    } catch {
      /* corps non-JSON */
    }
    throw new ApiError(code, res.status);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let title: string | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let cut: number;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (!event || !data) continue;
      const payload = JSON.parse(data) as { text?: string; title?: string; error?: string };
      if (event === "delta" && payload.text) ondelta(payload.text);
      else if (event === "done") title = payload.title ?? "";
      else if (event === "error") throw new ApiError(payload.error ?? "writing_failed", 502);
    }
  }
  if (title === null) throw new ApiError("writing_failed", 502);
  return title;
}

// ── Réorganisation de la bible pour la v2 (R5) ──

export interface ReorgNode {
  id: string;
  kind: "text" | "heading" | "lead";
  label: string;
  parent: string | null;
  section_title: string;
  chars: number;
  excerpt: string;
}
export interface ReorgMove {
  id: string;
  section: string;
  under: string | null;
}
export interface ReorgPlan {
  moves: ReorgMove[];
  extra_sections: Array<{ key: string; title: string }>;
}
export interface ReorgPreview {
  sections: Array<{ key: string; title: string; base: boolean; chars: number; headings: Array<{ level: number; text: string }> }>;
  safe: boolean;
}
export const getReorgStatus = (bibleId: string) =>
  request<{ needed: boolean; backup_at: number | null; blocks: number }>(`/bibles/${bibleId}/reorg`);
export const planReorg = (bibleId: string) =>
  request<{ key: string; nodes: ReorgNode[]; plan: ReorgPlan; preview: ReorgPreview }>(`/bibles/${bibleId}/reorg/plan`, json("POST", {}));
export const previewReorg = async (bibleId: string, key: string, plan: ReorgPlan) =>
  (await request<{ preview: ReorgPreview }>(`/bibles/${bibleId}/reorg/preview`, json("POST", { key, plan }))).preview;
export const applyReorg = (bibleId: string, key: string, plan: ReorgPlan) =>
  request<{ ok: true; backup_at: number }>(`/bibles/${bibleId}/reorg/apply`, json("POST", { key, plan }));
export const undoReorg = (bibleId: string) => request<{ ok: true }>(`/bibles/${bibleId}/reorg/undo`, json("POST", {}));

// ── Dossier d'une fiche (R5) : ses passages dans la bible ──

export interface DossierPassage {
  section_id: string;
  section_title: string;
  /** Titre du passage, null = la section entière. */
  heading: string | null;
  level: number;
  content_md: string;
  exact: boolean;
}
export interface DossierMention {
  section_id: string;
  section_title: string;
  heading: string | null;
  excerpt: string;
}
export interface Dossier {
  passages: DossierPassage[];
  mentions: DossierMention[];
  sections: Array<{ id: string; title: string }>;
  default_section_id: string | null;
}
export const getDossier = (bibleId: string, entryId: string) =>
  request<Dossier>(`/bibles/${bibleId}/codex/${entryId}/dossier`);
export const updatePassage = (bibleId: string, entryId: string, sectionId: string, original: string, next: string) =>
  request<Dossier>(
    `/bibles/${bibleId}/codex/${entryId}/dossier`,
    json("PUT", { section_id: sectionId, original_md: original, content_md: next }),
  );
export const createPassage = (bibleId: string, entryId: string, sectionId: string, text: string) =>
  request<Dossier>(`/bibles/${bibleId}/codex/${entryId}/dossier`, json("POST", { section_id: sectionId, content_md: text }));

// ── Vue d'ensemble de l'univers (R5) ──

export interface OverviewPart {
  title: string;
  icon: "map" | "users" | "flag" | "gem" | "quest" | "feather" | "sparkle" | "rule" | "bulb" | "palette";
  body_md: string;
  entries: string[];
}
export interface Overview {
  tagline: string;
  pitch: string;
  parts: OverviewPart[];
  threads: string[];
  generated_at: number;
}
export interface OverviewSession {
  id: string;
  status: string;
  format: string;
  created_at: number;
  finished_at: number | null;
  summary: string | null;
  character_name: string | null;
}
export interface OverviewData {
  overview: Overview | null;
  stale: boolean;
  sessions: OverviewSession[];
  sessions_count: number;
  writing: WritingThread[];
}
export const getOverview = (bibleId: string) => request<OverviewData>(`/bibles/${bibleId}/codex/overview`);
export const generateOverviewText = async (bibleId: string) =>
  (await request<{ overview: Overview }>(`/bibles/${bibleId}/codex/overview/generate`, json("POST", {}))).overview;

// ── Boîte canon (R5) : ce que les parties ont inventé, à trancher ──

export interface CanonProposal {
  id: string;
  session_id: string;
  axis: string;
  content_md: string;
  status: "pending" | "accepted" | "rejected";
  /** auto : invention du MJ · gap : réponse à une zone floue · comment : retour de l'auteur. */
  source: "auto" | "gap" | "comment";
  source_comment: string | null;
  created_at: number;
}
export const listPendingProposals = async (bibleId: string) =>
  (await request<{ proposals: CanonProposal[] }>(`/bibles/${bibleId}/proposals?status=pending`)).proposals;
export const decideProposal = (bibleId: string, id: string, action: "accept" | "reject", contentMd?: string) =>
  request<{ proposal: CanonProposal; woven?: { summary: string; sections: string[] } | null }>(
    `/bibles/${bibleId}/proposals/${id}`,
    json("POST", { action, ...(contentMd ? { content_md: contentMd } : {}) }),
  );

export const setUniverseTheme = async (bibleId: string, palette: Palette | null) =>
  (await request<{ theme: Palette | null }>(`/bibles/${bibleId}/codex/theme`, json("PUT", { palette }))).theme;
export const entryImageFromReference = async (bibleId: string, entryId: string, imageId: string) =>
  (
    await request<{ entry: CodexEntry }>(
      `/bibles/${bibleId}/codex/${entryId}/image/from-reference`,
      json("POST", { image_id: imageId }),
    )
  ).entry;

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

/** Fusionne des fiches en une (celle d'id `into`) : alias, textes, liens et images suivent. */
export const mergeEntries = (bibleId: string, body: { ids: string[]; into: string; name?: string; kind?: CodexKind }) =>
  request<{ entry: CodexEntry; removed: string[] }>(`/bibles/${bibleId}/codex/merge`, json("POST", body));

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

/** Une voie d'un choix décisif : une carte à l'écran. */
export interface PivotOption {
  name: string;
  pitch: string;
  /** Ce que le joueur « dit » en la prenant. */
  action: string;
}

export interface Pivot {
  title: string;
  options: PivotOption[];
}

export interface ChoiceGroup {
  character: string | null;
  /** Personnage visé (à une table) ; null quand le groupe vaut pour tous. */
  character_id?: string | null;
  options: string[];
}

/** Scène courante : décor, présents, éléments cliquables, options. */
export interface SceneView {
  location: string | null;
  present: string[];
  hotspots: Hotspot[];
  choices: ChoiceGroup[];
  /** Choix décisif (rare) : des cartes à la place des options. */
  pivot?: Pivot | null;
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
  /** Ajouts de l'auteur en cours de partie : fil rouge en vigueur, événements. */
  direction?: Direction;
  /** Partie dont celle-ci est la suite, et son rang dans la saga. */
  sequel_of?: string | null;
  episode?: number;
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
  /** Personnage de la session (celui de l'hôte à une table). */
  character_id?: string;
  /** État de chaque personnage de la table, par clé d'état. */
  characters?: Record<string, TableCharacterState>;
  /** Clés d'état des personnages dont l'action attend la résolution. */
  submitted?: string[];
  /** Sièges de la table (clé d'état → J1…). */
  seats?: Record<string, string>;
  /** Curseur du fil d'events : à redonner au socket pour ne rien rejouer. */
  cursor?: TableCursor;
  /** Une narration est en cours (la suite arrive par le socket). */
  resolving?: boolean;
  /** Le membre qui regarde : son rôle et le personnage qu'il incarne. */
  me?: { user_id: string; role: "host" | "player"; character_id: string | null };
  log: Array<{
    role: "gm" | "player";
    text: string;
    narration?: string;
    talk?: { with: string[]; phase: TalkPhase };
  }>;
  summary_md?: string | null;
}

export interface TableCharacterState {
  souffle: number;
  skills: SkillEntry[];
  pending_roll: RollRequest | null;
  last_roll: RollResult | null;
}

export interface TableCursor {
  epoch: string;
  seq: number;
}

/**
 * Réponse d'une action à une table (multi M1) : jamais de flux, la narration
 * arrive par le socket. `waiting` : on attend d'autres joueurs ; `queued` : une
 * narration est en cours ; `resolving` : le tour part.
 */
export interface TableTurnAck {
  status: "waiting" | "queued" | "resolving";
  reason?: string;
  awaiting?: string[];
  submitted?: number;
  lock_age_ms?: number | null;
}

export const submitTableTurn = (id: string, body: unknown) =>
  request<TableTurnAck>(`/sessions/${id}/turn`, json("POST", body));
export const submitTableSetup = (id: string, answers: string[]) =>
  request<TableTurnAck>(`/sessions/${id}/setup`, json("POST", { answers }));
export const forceTableTurn = (id: string) =>
  request<TableTurnAck>(`/sessions/${id}/turn/resolve`, json("POST", {}));

export interface CharacterCard {
  id: string;
  name: string;
  sheet: Record<string, unknown> | null;
  is_canon: boolean;
  mine?: boolean;
  skills?: Array<{ name: string; tier: string; note?: string }>;
}

export type SessionFormat = "oneshot" | "mini" | "campaign";

export interface CharacterStory {
  character: CharacterCard & { bible_id: string; skills: Array<{ name: string; tier: string; note?: string }>; origin: string; created_at: number };
  bible: { id: string; title: string; owner: boolean };
  games: Array<{ id: string; format: string; status: string; mode: string; summary_md: string | null; created_at: number; finished_at: number | null }>;
  proposals: Array<{ id: string; session_id: string; status: string; source: string; content_md: string; created_at: number }>;
}
export const getCharacterStory = (id: string) => request<CharacterStory>(`/characters/${id}/story`);
export const deleteSession = (id: string) => request<{ ok: true }>(`/sessions/${id}`, { method: "DELETE" });

// ── Création de personnage (questionnaire éclair, forge complète) ──

export interface QuizQuestion {
  question: string;
  choices: Array<{ label: string; description: string }>;
}
export const embodyQuiz = async (bibleId: string): Promise<QuizQuestion[]> => {
  const r = await request<{ questions: Array<{ question: string; choices: Array<string | { label?: string; description?: string }> }> }>(
    "/characters/embody-quiz",
    json("POST", { bible_id: bibleId }),
  );
  return r.questions.map((q) => ({
    question: q.question,
    choices: (q.choices ?? [])
      .map((c) => (typeof c === "string" ? { label: c, description: "" } : { label: c.label ?? "", description: c.description ?? "" }))
      .filter((c) => c.label),
  }));
};
export const embodyAnswers = (bibleId: string, answers: Array<{ question: string; answer: string }>) =>
  request<CharacterCard>("/characters/embody-quiz/answers", json("POST", { bible_id: bibleId, answers }));

export interface SheetField {
  key: string;
  label: string;
  type: "text" | "select";
  required: boolean;
  options: string[];
  suggestions: string[];
  hint: string | null;
  show_if?: Array<{ field: string; values: string[] }>;
  hide_if?: Array<{ field: string; values: string[] }>;
}
/** Fiche générique, quand la bible n'a pas encore de fiche dérivée. */
export const GENERIC_FIELDS: SheetField[] = [
  { key: "name", label: "Nom", type: "text", required: true, options: [], suggestions: [], hint: null },
  { key: "concept", label: "Concept en une phrase", type: "text", required: true, options: [], suggestions: [], hint: null },
  { key: "temperament", label: "Tempérament", type: "text", required: false, options: [], suggestions: [], hint: null },
  { key: "ability", label: "Capacité principale", type: "text", required: false, options: [], suggestions: [], hint: null },
  { key: "weakness", label: "Faiblesse ou coût", type: "text", required: false, options: [], suggestions: [], hint: null },
  { key: "hook", label: "Accroche narrative", type: "text", required: false, options: [], suggestions: [], hint: "Ce que le personnage veut, fuit ou cache." },
];
export const getSheetSchema = (bibleId: string) =>
  request<{ status: "ready"; version: number; schema: { fields: SheetField[] } } | { status: "none" }>(`/bibles/${bibleId}/sheet-schema`);
export const suggestSheetField = (bibleId: string, fieldKey: string, sheet: Record<string, string>) =>
  request<{ value: string }>("/characters/suggest", json("POST", { bible_id: bibleId, field_key: fieldKey, sheet }));
export interface SheetIssue {
  field: string;
  severity: "blocking" | "info";
  message: string;
}
export const validateSheet = (bibleId: string, sheet: Record<string, string>) =>
  request<{ issues: SheetIssue[] }>("/characters/validate", json("POST", { bible_id: bibleId, sheet }));
export const createCharacter = (bibleId: string, name: string, sheet: Record<string, string>) =>
  request<CharacterCard>("/characters", json("POST", { bible_id: bibleId, name, sheet_json: sheet }));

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

/** « Jouer la suite » : même univers, même personnage, même format. */
export const createSequel = (sessionId: string) =>
  request<{ session_id: string; setup_questions: string[]; mode: string }>(
    "/sessions",
    json("POST", { sequel_of: sessionId }),
  );

export interface DirectionEvent {
  id: string;
  text: string;
  created_at: number;
  /** Pas encore reçu par le MJ : il l'amènera au prochain tour. */
  pending: boolean;
}

export interface Direction {
  trame: string | null;
  events: DirectionEvent[];
}

/** Oriente une partie en cours : événement à amener, fil rouge revu, retrait. */
export const setDirection = async (
  id: string,
  body: { event?: string; trame?: string | null; cancel_event?: string },
) => (await request<{ direction: Direction }>(`/sessions/${id}/direction`, json("POST", body))).direction;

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

// ── Livre de la partie ──

export interface ChapterRecord {
  chapter_index: number;
  title: string;
  turn_start: number;
  turn_end: number;
  text_md: string | null;
  written_at: number | null;
}

export interface Book {
  chapters: ChapterRecord[];
  /** Nombre d'entrées de l'historique (joueur et MJ). */
  total: number;
  /** Début de la partie pas encore mise en chapitre. */
  open_start: number;
  /** Saga : tome d'avant, tome d'après, numérotation continue des chapitres. */
  saga?: BookSaga;
}

export interface BookSaga {
  episode: number;
  previous: { id: string; episode: number } | null;
  next: { id: string; episode: number } | null;
  /** Chapitres des tomes précédents : le premier d'ici porte ce numéro + 1. */
  chapter_offset: number;
}

export interface BookEntry {
  index: number;
  role: "user" | "assistant";
  text: string;
}

export interface ChapterCut {
  turn_end: number;
  title?: string;
}

export const getBook = (id: string) => request<Book>(`/sessions/${id}/book`);

export const getBookTranscript = async (id: string, start = 0, end?: number) =>
  (
    await request<{ entries: BookEntry[] }>(
      `/sessions/${id}/book/transcript?start=${start}${end === undefined ? "" : `&end=${end}`}`,
    )
  ).entries;

export const cutChapter = (id: string, cut: Partial<ChapterCut> = {}) =>
  request<Book>(`/sessions/${id}/book/cut`, json("POST", cut));

export const saveChapterCuts = (id: string, chapters: ChapterCut[]) =>
  request<Book>(`/sessions/${id}/book/cuts`, json("PUT", { chapters }));

export const editChapter = (id: string, index: number, patch: { title?: string; text_md?: string }) =>
  request<Book>(`/sessions/${id}/book/chapters/${index}`, json("PATCH", patch));

export const proposeChapters = (id: string) =>
  request<{ from: number; chapters: Array<{ turn_start: number; turn_end: number; title: string }> }>(
    `/sessions/${id}/book/propose`,
    { method: "POST" },
  );

export const getBookShare = async (id: string) =>
  (await request<{ token: string | null }>(`/sessions/${id}/book/share`)).token;
export const createBookShare = async (id: string) =>
  (await request<{ token: string }>(`/sessions/${id}/book/share`, { method: "POST" })).token;
export const revokeBookShare = (id: string) => request<{ token: null }>(`/sessions/${id}/book/share`, { method: "DELETE" });

export interface PublicBook {
  title: string;
  character_name: string | null;
  finished: boolean;
  /** Rang du tome dans la saga, et chapitres des tomes précédents. */
  episode?: number;
  chapter_offset?: number;
  chapters: Array<{ chapter_index: number; title: string; text_md: string }>;
}
export const getPublicBook = (token: string) => request<PublicBook>(`/books/${encodeURIComponent(token)}`);

/** Adresse publique d'un livre partagé. */
export const publicBookUrl = (token: string) => `${location.origin}/v2/#/livre/${token}`;
