-- Migration 0018 : sauvegarde des sections avant une réorganisation (R5).
-- Une seule sauvegarde par bible, la dernière : « Annuler la réorganisation »
-- remet exactement les sections d'avant (identifiants compris).
CREATE TABLE bible_section_backups (
  bible_id TEXT PRIMARY KEY REFERENCES bibles(id),
  sections_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
