-- Description par le modèle de l'image d'une fiche du codex, pour le MJ qui
-- ne voit pas les images. image_described_key est la clé R2 décrite : une
-- image remplacée ne garde pas la description de la précédente.
ALTER TABLE codex_entries ADD COLUMN image_description TEXT;
ALTER TABLE codex_entries ADD COLUMN image_described_key TEXT;
