-- Migration 0019 : le livre d'une partie, découpé en chapitres.
-- Un chapitre n'est PAS un acte : l'acte borne la mémoire du MJ (technique),
-- le chapitre borne le récit (éditorial). Ils vivent donc dans deux tables, et
-- un chapitre peut être redécoupé après coup sans toucher au contexte de jeu.
-- [turn_start, turn_end[ : indices des entrées `turn:` du Durable Object ;
-- la partie ouverte (après le dernier chapitre) n'est pas stockée.
CREATE TABLE session_chapters (
  session_id TEXT NOT NULL REFERENCES game_sessions(id),
  chapter_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  turn_start INTEGER NOT NULL,
  turn_end INTEGER NOT NULL,
  text_md TEXT,
  written_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, chapter_index)
);
