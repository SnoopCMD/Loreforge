-- Migration 0017 : vue d'ensemble de l'univers (R5).
-- Une synthèse rédigée par l'IA (accroche, présentation, parties choisies pour
-- CET univers, pistes ouvertes), stockée telle quelle et régénérée à la demande
-- quand la bible ou le codex ont changé depuis.
ALTER TABLE bibles ADD COLUMN overview_json TEXT;
