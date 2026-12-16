-- Migration 0020 : lien public de lecture du livre d'une partie.
-- Un lien par partie au plus ; le supprimer le révoque (le jeton ne revient pas).
CREATE TABLE book_shares (
  token TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE REFERENCES game_sessions(id),
  created_at INTEGER NOT NULL
);
