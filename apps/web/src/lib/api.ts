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
