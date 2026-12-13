-- Migration 0013 : codex d'entités (refonte R1, SPEC §11).
-- Le codex structure la bible en entrées typées — lieux, personnages,
-- factions, objets, quêtes, concepts, règles — reliées entre elles. C'est la
-- base du jeu « point & click » (carte, portraits, journal) et du contexte de
-- scène du MJ v2. Les sections restent la prose libre de l'auteur ; rien ici
-- ne modifie canon_md ni le prompt de session (R2).

CREATE TABLE codex_entries (
  id TEXT PRIMARY KEY,                        -- uuid
  bible_id TEXT NOT NULL REFERENCES bibles(id),
  kind TEXT NOT NULL,                         -- location|character|faction|item|quest|concept|rule
  name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',    -- JSON : autres noms (surlignage, recherche)
  summary TEXT NOT NULL DEFAULT '',           -- une ou deux phrases, ce que le MJ lit d'abord
  body_md TEXT NOT NULL DEFAULT '',           -- texte libre
  fields_json TEXT NOT NULL DEFAULT '{}',     -- JSON : champs propres au type (voir codex/kinds.ts)
  image_r2_key TEXT,                          -- portrait, décor ou illustration fournie par l'auteur
  image_content_type TEXT,
  status TEXT NOT NULL DEFAULT 'canon',       -- canon | draft (extraite par l'IA, à valider)
  source_section_id TEXT,                     -- section d'où l'entrée a été extraite
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_codex_entries_bible ON codex_entries(bible_id, kind, sort_order);

-- Liens orientés entre entrées : « Théoden — règne sur → Edoras ».
CREATE TABLE codex_links (
  id TEXT PRIMARY KEY,
  bible_id TEXT NOT NULL REFERENCES bibles(id),
  from_id TEXT NOT NULL REFERENCES codex_entries(id),
  to_id TEXT NOT NULL REFERENCES codex_entries(id),
  relation TEXT NOT NULL DEFAULT '',          -- libellé libre (« vit à », « membre de »…)
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_codex_links_bible ON codex_links(bible_id);
CREATE INDEX idx_codex_links_from ON codex_links(from_id);
CREATE INDEX idx_codex_links_to ON codex_links(to_id);
