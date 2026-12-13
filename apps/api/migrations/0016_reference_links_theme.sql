-- Migration 0016 : galerie de références dans l'atelier (R5).
-- Une image de tableau peut être rattachée à des fiches du codex (« ce
-- portrait, c'est Maëlle ; ce décor, c'est le Gué gris »). Sans clé étrangère :
-- chaque suppression (image, tableau, fiche, bible) nettoie ses liens.
CREATE TABLE moodboard_image_entries (
  image_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  bible_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (image_id, entry_id)
);
CREATE INDEX idx_moodboard_image_entries_entry ON moodboard_image_entries(bible_id, entry_id);

-- Thème de l'univers : une palette (8 couleurs, voir bibles/palette.ts) tirée
-- d'un tableau analysé. Les nouvelles parties la prennent par défaut.
ALTER TABLE bibles ADD COLUMN theme_json TEXT;
