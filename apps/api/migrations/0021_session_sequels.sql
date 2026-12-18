-- Suites de partie : une session peut continuer une partie précédente du même
-- univers. Pas de clé étrangère : supprimer la partie d'origine ne doit pas
-- être bloqué par ses suites (le lien est simplement remis à NULL).
ALTER TABLE game_sessions ADD COLUMN sequel_of TEXT;
CREATE INDEX IF NOT EXISTS idx_game_sessions_sequel_of ON game_sessions (sequel_of);
