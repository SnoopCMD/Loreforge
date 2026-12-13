-- Migration 0014 : carte de l'univers (refonte R5).
-- Une image de carte par bible, et la position de chaque lieu dessus, en
-- fraction de la largeur et de la hauteur (0..1) : l'épingle reste au bon
-- endroit quelle que soit la taille d'affichage.

ALTER TABLE codex_entries ADD COLUMN map_x REAL;
ALTER TABLE codex_entries ADD COLUMN map_y REAL;

CREATE TABLE codex_maps (
  bible_id TEXT PRIMARY KEY REFERENCES bibles(id),
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
