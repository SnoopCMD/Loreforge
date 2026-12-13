-- Migration 0015 : style visuel d'un univers (R5, galerie d'assets).
-- Texte libre de l'auteur (« gravure sur cuivre, tons sépia », « néon,
-- science-fiction rétro »…), repris par toutes les images générées : portraits,
-- décors, objets et peinture de la carte. NULL = style par défaut.
ALTER TABLE bibles ADD COLUMN art_style TEXT;
