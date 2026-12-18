// Lecture publique d'un livre de partie, par son lien de partage.
// Sans compte : le jeton (aléatoire, 128 bits) EST l'autorisation. On ne sert
// que les chapitres écrits — jamais les échanges bruts, ni rien de la bible.

import { Hono } from "hono";
import { loadSaga } from "./saga";
import type { AppEnv } from "../env";

export const publicBooks = new Hono<AppEnv>();

/** Jeton de partage : 16 octets aléatoires, en base64url. */
export function generateShareToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

publicBooks.get("/:token", async (c) => {
  const token = c.req.param("token");
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return c.json({ error: "not_found" }, 404);

  const session = await c.env.DB.prepare(
    `SELECT s.id, s.status, b.title AS bible_title, ch.name AS character_name
     FROM book_shares sh
     JOIN game_sessions s ON s.id = sh.session_id
     JOIN bibles b ON b.id = s.bible_id
     LEFT JOIN characters ch ON ch.id = s.character_id
     WHERE sh.token = ?`,
  )
    .bind(token)
    .first<{ id: string; status: string; bible_title: string; character_name: string | null }>();
  if (!session) return c.json({ error: "not_found" }, 404);

  const { results } = await c.env.DB.prepare(
    `SELECT chapter_index, title, text_md FROM session_chapters
     WHERE session_id = ? AND text_md IS NOT NULL ORDER BY chapter_index`,
  )
    .bind(session.id)
    .all<{ chapter_index: number; title: string; text_md: string }>();

  // Une suite numérote ses chapitres à la suite du tome précédent.
  const saga = await loadSaga(c.env.DB, session.id);
  c.header("cache-control", "no-store");
  return c.json({
    title: session.bible_title,
    episode: saga.episode,
    chapter_offset: saga.chapter_offset,
    character_name: session.character_name,
    finished: session.status === "finished",
    chapters: results,
  });
});
