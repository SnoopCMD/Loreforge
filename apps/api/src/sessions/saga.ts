// Saga : une partie et ses suites forment une chaîne d'épisodes. Le livre de
// chaque épisode continue celui d'avant : les chapitres se numérotent d'un
// bout à l'autre, et l'on passe d'un tome au suivant.
//
// Tout se lit dans D1 (game_sessions.sequel_of, session_chapters) : le Worker
// comme le Durable Object peuvent s'en servir.

/** Garde-fou contre une chaîne cyclique ou démesurée. */
const MAX_DEPTH = 50;

export interface SagaLink {
  id: string;
  episode: number;
}

export interface Saga {
  /** Rang de la partie dans la saga (1 = la toute première). */
  episode: number;
  previous: SagaLink | null;
  next: SagaLink | null;
  /** Chapitres des épisodes précédents : le premier d'ici porte ce numéro + 1. */
  chapter_offset: number;
}

/** Les épisodes qui précèdent, du plus proche au plus ancien. */
async function ancestors(db: D1Database, sessionId: string): Promise<string[]> {
  const out: string[] = [];
  let current: string | null = sessionId;
  for (let i = 0; i < MAX_DEPTH && current; i++) {
    const row: { sequel_of: string | null } | null = await db
      .prepare(`SELECT sequel_of FROM game_sessions WHERE id = ?`)
      .bind(current)
      .first<{ sequel_of: string | null }>();
    current = row?.sequel_of ?? null;
    if (current) {
      if (out.includes(current) || current === sessionId) break;
      out.push(current);
    }
  }
  return out;
}

export async function loadSaga(db: D1Database, sessionId: string): Promise<Saga> {
  const before = await ancestors(db, sessionId);
  let offset = 0;
  if (before.length) {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM session_chapters
         WHERE session_id IN (${before.map(() => "?").join(", ")})`,
      )
      .bind(...before)
      .first<{ n: number }>();
    offset = row?.n ?? 0;
  }
  const next = await db
    .prepare(`SELECT id FROM game_sessions WHERE sequel_of = ? ORDER BY created_at LIMIT 1`)
    .bind(sessionId)
    .first<{ id: string }>();
  const episode = before.length + 1;
  return {
    episode,
    previous: before[0] ? { id: before[0], episode: episode - 1 } : null,
    next: next ? { id: next.id, episode: episode + 1 } : null,
    chapter_offset: offset,
  };
}

/** Fin du dernier chapitre écrit de l'épisode précédent, pour la continuité. */
export async function previousEpisodeTail(
  db: D1Database,
  previousId: string,
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT text_md FROM session_chapters
       WHERE session_id = ? AND text_md IS NOT NULL AND text_md != ''
       ORDER BY chapter_index DESC LIMIT 1`,
    )
    .bind(previousId)
    .first<{ text_md: string }>();
  return row?.text_md ?? null;
}
