# Loreforge — Audit & plan de refonte

> Audit du 13/12/2026, **mis à jour sur `main` @ 77a1007** (la première passe portait sur une copie locale en retard de 44 commits : actes, tables multijoueurs, palettes de session, sessions d’écriture). Objectif de la refonte : **immersion joueur** (point & click façon menu de RPG : carte, quêtes, scène illustrée), **confort auteur**, **sobriété tokens / mémoire**.

---

## 1. État des lieux

### Ce qui est solide (à garder)

| Brique | Fichiers | Verdict |
|---|---|---|
| Auth (mot de passe + magic link Resend) | `src/auth/*` | Garder tel quel |
| Import de bibles (md, zip, pdf, docx) + R2 | `src/bibles/extract.ts`, `normalize.ts` | Garder |
| Moteur de dés (difficulté, avantage, dice pool, critiques) | `src/sessions/rules.ts` | Garder : logique pure, testée, indépendante de l'UI |
| Arbre de compétences persistant | `rules.ts`, migration 0008 | Garder, à intégrer à l'état structuré |
| Boucle de canonisation (inventions → propositions → merge) | `bibles/proposals.ts`, `do.ts#finish` | Garder le principe, changer la source (voir §3) |
| TTS Cartesia | `src/tts/routes.ts` | Garder |
| Squelette Durable Object (1 DO = 1 session, persistance atomique du tour) | `sessions/do.ts` | Garder le squelette, réécrire le protocole |

À garder aussi, arrivés depuis : **actes** (contexte borné à l’acte courant + fiche mémoire par acte), **tables partagées** (WebSocket sur le DO, plusieurs joueurs), **palettes de session** issues des tableaux d’ambiance (8 variables CSS : la base du thème par univers), **sessions d’écriture assistée**, **tissage** des propositions dans le texte.

Le back fait environ 12 000 lignes de TypeScript, bien couvertes par les tests, et le typecheck passe.

### Ce qui bloque la direction voulue

1. **Front monolithique** : `public/app.js` fait 6 103 lignes de JS vanilla (+ 2 058 lignes de CSS), avec un état global, des templates `innerHTML` et tous les écrans cachés dans un seul `index.html`. Un écran de scène illustré, une carte interactive et un journal de quêtes ne s'y greffent pas sans tout alourdir. **→ Repartir de zéro.**
2. **La bible n'a pas d'entités** : c'est du Markdown libre découpé en sections et dossiers. Le moteur ne lit qu'un `canon_md` plat. Il n'existe donc aucun objet « Lieu » (avec image et position sur une carte), « PNJ » (avec portrait), « Objet » ou « Quête » (avec objectifs). Sans ça, pas de carte, de hotspots, de portraits ni de journal. **→ C'est le chantier central.**
3. **Le MJ parle en texte libre + 7 balises XML** (`<roll>`, `<lore>`, `<invention>`, `<fait>`, `<skill>`, `<souffle>`, `<scene_break>`) parsées à la volée. Le front *devine* ensuite les choix dans la prose (`extractActionChips`), et un second appel « relance » rattrape les tours qui finissent sans question. C'est fragile, et ça ne peut pas piloter une UI point & click (qui a besoin de savoir *où* on est, *qui* est présent et *quoi* est cliquable). **→ Protocole à réécrire en sortie structurée.**

### Problèmes et risques constatés

- ✅ **Lien magique renvoyé dans la réponse HTTP** : corrigé en amont (`ENVIRONMENT: "production"` par défaut, `development` seulement via `npm run dev`). R0 ajoute une seconde garde : même mal configuré, le lien n'est renvoyé que sur un hôte local.
  *Effet de bord de l'audit* : une ligne `magic_link_tokens` pour `audit-probe@example.invalid` a été créée en prod. Elle est inoffensive et expire d'elle-même.
- **CI rouge** sur les deux derniers commits de `main` (« Session : des options jouables… », « Mobile : deux portes… »). À regarder en R0. En local, un crash intermittent de workerd (`0xC0000409`) a été vu une fois ; non reproduit sur 5 relances.
- ✅ **SPEC abîmée** (copie de travail ré-échappée, §6bis et §8.3 perdus) : restaurée depuis git, la copie abîmée est sauvegardée hors du dépôt. Les décisions de la refonte sont ajoutées en §11.
- **README** : la carte du dépôt a été remise à jour en amont, mais la partie « Milestones » et le modèle cité (`claude-opus-4-8`) restent anciens.
- **Canon tronqué à l'aveugle** au-delà de 120 000 caractères (`slice(0, MAX_CANON_CHARS)`) : la fin de la bible disparaît du prompt système.
- **Le service worker met en cache les réponses API** (network-first avec repli) : des données privées restent dans le cache navigateur après déconnexion.

---

## 2. Tokens & mémoire : où part l'argent aujourd'hui

Chemin d'un tour de jeu (`do.ts#generate`) :

| Poste | Aujourd'hui | Problème |
|---|---|---|
| Prompt système | Canon **entier** jusqu'à 120k caractères (≈ 35k tokens) + règles (≈ 3k) | Écrit en cache 1h **au tarif ×2** à chaque session et à chaque expiration. Payé en relecture (×0,1) à chaque tour. Entre 100k et 120k caractères, il fait **doublon** avec les extraits RAG. |
| Historique | ✅ Borné à l'**acte courant** (clôture souple à 20 tours, forcée à 35), avec fiche mémoire par acte | Déjà réglé en amont : le préfixe ne glisse plus. Reste à faire produire les fiches d'acte par un modèle plus léger. |
| Appels annexes | Fiche lore, tri des zones floues, audit des jets : chacun un appel **Sonnet** | Tâches courtes et mécaniques : candidates évidentes à Haiku 5.5. |
| Contexte du tour | Souffle + jusqu'à 60 faits + compétences + extraits RAG, en clair | Non caché (volontairement). Il grossit avec la partie, sans tri par pertinence. |
| Relance | 2e appel complet si le tour finit « fermé » | Coût évitable avec une sortie structurée où `choices` est obligatoire. |
| Résumé de fin | Ré-envoie system + 40 messages | Évitable si l'on résume au fil de l'eau. |
| KV | `syncKV` réécrit l'état public **et 20 tours de log** dans KV à chaque tour et à chaque `GET /state` | Écritures KV payantes et inutiles : le DO est déjà la source rapide. |
| Modèles | Sonnet 5 partout, Opus 4.8 pour la richesse | Les tâches mécaniques (classer, reformuler, résumer) ne justifient pas ce niveau. |

### Ce que propose la refonte

1. **Digest du monde** (2-4k tokens) généré une fois à l'analyse de la bible. Il remplace le canon entier dans le prompt système. Le détail arrive par la scène (point 2).
2. **Contexte de scène par entités** : le DO sait où l'on est (`location_id`) et qui est présent (`npc_ids`). Il injecte seulement ces fiches, plus la quête active (≈ 1-3k tokens). Le RAG vectoriel devient un filet de secours pour les requêtes libres, et plus la voie principale.
3. **Mémoire par actes** : déjà en place. Il reste à faire produire les fiches d'acte par Haiku, et à les nourrir de l'état structuré (lieux visités, quêtes) une fois le codex arrivé.
4. **État structuré compact** (inventaire, quêtes, PNJ connus, faits) envoyé en JSON court et filtré par pertinence pour la scène.
5. **Routage des modèles** : Sonnet 5.5 (`claude-sonnet-5-5`) pour la narration, Haiku 5.5 (`claude-haiku-5-5`) pour les résumés de chapitre, la classification, la reformulation des lacunes et l'extraction d'entités, Opus réservé à l'analyse de richesse à la demande.
6. **Suppression** : cache KV de session, appel de relance, résolution lore côté serveur (le front connaît le codex et surligne lui-même les noms : 0 token).

Ordre de grandeur attendu sur une partie longue : **un coût d'entrée par tour 3 à 10× plus faible**, et une latence du premier token plus courte (prompt plus petit).

---

## 3. Protocole MJ v2 (le pivot technique)

Aujourd'hui, le MJ écrit de la prose avec des balises dedans. Demain :

1. **La narration est streamée en texte pur** (le ressenti « live » reste le même).
2. **Le tour se termine par un appel d'outil `scene_update`** (tool use, schéma strict) :

```jsonc
{
  "location": "loc_edoras",            // id du codex, ou "new:Nom" si invention
  "present": ["npc_theoden", "npc_guard"],
  "hotspots": [                         // ce qui est cliquable dans la scène
    { "id": "h1", "label": "Parler au garde", "target": "npc_guard", "kind": "talk" },
    { "id": "h2", "label": "Examiner la bannière", "kind": "inspect" },
    { "id": "h3", "label": "Route vers le Gouffre", "target": "loc_gouffre", "kind": "travel" }
  ],
  "choices": ["Demander audience au roi", "Se fondre dans la foule"],  // 2-3, obligatoires
  "roll": null,                         // ou { reason, difficulty, stance, dice, skills }
  "patch": {
    "souffle": 0, "items_add": [], "items_remove": [],
    "quests": [{ "id": "q_rohirrim", "objective": "Rencontrer la garde de Rohan" }],
    "facts": [], "skills": [], "inventions": [], "npcs_met": ["npc_guard"]
  }
}
```

Ce que ça apporte :

- L'UI sait **exactement** quoi afficher : décor, portraits, hotspots, choix, dé. Plus de devinette.
- La relance disparaît (`choices` est requis par le schéma).
- Plus de `<lore>` inline : le front surligne les noms connus du codex.
- Les inventions sont des objets typés, rattachés à une entité, donc plus simples à canoniser.
- `rules.ts` (les dés) ne bouge pas.

---

## 4. Côté joueur : vers le point & click

La référence fournie (menu à onglets **Personnage · Inventaire · Chroniques · Carte · Quêtes**, carte parchemin à marqueurs, journal de quêtes illustré) se traduit ainsi :

### Écran de scène (cœur du jeu)
- **Illustration plein cadre du lieu courant** (image de l'auteur, ou générée et mise en cache par lieu, jamais par tour).
- **Hotspots** posés sur la scène ou listés dans un bandeau : PNJ (portrait), objets, sorties. Un clic produit une action envoyée comme tour (« Parler au garde »).
- **Narration en panneau parchemin** en bas, façon visual novel : texte streamé, voix TTS existante, défilement par phrase.
- **Choix en boutons** + champ **« Autre action… »** toujours disponible : la liberté du texte reste, elle n'est simplement plus obligatoire.
- **Dialogue** : portrait du PNJ en grand, et ses répliques en bulles.
- **Jet de dé** mis en scène (poignée de d6, dés annulés, critique), avec les orbes de Souffle.

### Menu de jeu à onglets (comme la référence)
- **Carte** : carte du monde importée par l'auteur, marqueurs de lieux, filtres (quête dispo, mystère, découvert), brouillard sur les lieux non découverts, voyage d'un clic. Une info-bulle reprend le modèle « Meeting with Théoden » : titre, résumé, objectif courant.
- **Quêtes** : trames de la bible sous forme de chapitres, avec objectifs à jour (pilotés par `patch.quests`), lieu et distance, illustration, récompenses.
- **Personnage** : fiche + arbre de compétences (paliers existants).
- **Inventaire** : objets acquis (nouveau, via `patch.items_*`).
- **Chroniques** : résumés de chapitres (gratuits, puisqu'issus de la mémoire par chapitres) et faits établis.

### Jusqu'où pousser ?
- **V1 recommandée** : scène illustrée fixe + hotspots + choix + menu à onglets. Pas d'avatar qui se déplace ni de pathfinding : l'essentiel de l'immersion pour une fraction du coût.
- **Plus tard** : hotspots positionnés à la main par l'auteur sur l'image, ambiance sonore par lieu, transitions de voyage sur la carte, navigation manette/clavier (onglets L/R comme la référence).

---

## 5. Côté auteur : du document au codex

### Codex d'entités (remplace les sections comme source de vérité)
Types d'entrée : **Lieu, Personnage, Faction, Objet, Trame/Quête, Concept, Règle**. Chacun a :
- des **champs utiles au jeu** : un lieu a une image, une position sur la carte, des lieux reliés et une ambiance ; un PNJ a un portrait, un lieu habituel, des motivations et une voix ; une quête a des chapitres, des objectifs et des récompenses ;
- un **texte libre** (le Markdown d'aujourd'hui, qui reste) ;
- des **liens** entre entrées (« Théoden → Edoras »).

Les sections et dossiers actuels deviennent un espace de **notes libres** rattachables à une entrée.

### Outils auteur
- **Migration assistée** : un passage d'IA (Haiku, une fois) extrait les entités du Markdown existant et l'auteur valide en lot. Aucune bible existante n'est perdue.
- **Éditeur de carte** : import d'une image de carte, épingles de lieux posées par glisser-déposer, liaisons entre lieux.
- **Galerie d'assets** : upload R2 des portraits, décors et cartes. Génération IA optionnelle (Workers AI) déclenchée **par l'auteur**, entité par entité.
- **Richesse calculée sans IA** à partir de la complétude du codex (lieu sans image ni description, PNJ sans motivation, quête sans objectif). Les zones floues deviennent des **champs vides cliquables** ; l'analyse IA reste un bonus à la demande. Tokens économisés à chaque édition.
- **Boîte de réception canon unique** : inventions de session, réponses aux zones floues et retours, chacune rattachée à l'entité concernée, avec « accepter / éditer / rejeter ».
- **« Jouer ici »** depuis n'importe quel lieu ou quête, pour tester une scène de sa bible en un clic.
- **Thème par univers** (suggestion) : chaque bible choisit sa palette et sa typo (parchemin et or façon référence, cosmique violet actuel, etc.). Le jeu prend ainsi l'identité de l'univers de l'auteur, pas celle de l'app.

---

## 6. Garder, réécrire, supprimer

| Garder | Réécrire de zéro | Supprimer |
|---|---|---|
| Auth, import/extraction, R2 | **Front entier** → nouvelle app `apps/web` (Vite + Svelte 5 ou Preact, composants, build vers les assets du Worker) | Cache KV de l'état de session (`syncKV`) |
| `rules.ts` (dés, Souffle, compétences) | **Protocole MJ** : `prompt.ts` + `tags.ts` → sortie structurée `scene_update` | Appel de relance + `turnEndsOpen` |
| Squelette du DO, persistance atomique | **Modèle de bible** : codex d'entités (nouvelles tables), sections réduites à des notes | `<lore>` + `lore.ts` + endpoint `/lore` (surlignage côté client) |
| Boucle canon, tissage, actes, tables partagées (WebSocket), `transport.js` | **Contexte de scène** (entités du lieu courant) au lieu du canon entier | `extractActionChips` et autres heuristiques de parsing du front |
| TTS, RAG (en filet de secours) | Calcul de richesse (déterministe + IA optionnelle) | Polling de la richesse (déjà en SSE ailleurs) |

---

## 7. Feuille de route proposée

| Phase | Contenu | Livrable vérifiable |
|---|---|---|
| **R0 — Assainissement** ✅ | Garde par hôte sur le lien magique, SPEC restaurée + §11, mock Anthropic déterministe (CI), scaffold `apps/web` (Svelte 5 + Vite), design system à deux niveaux (thème principal + thème d'univers), build sous `/v2/` en CI | Ancien et nouveau front coexistent (`/` vs `/v2/`) ; vitrine sur `/v2/#/design` |
| **R1 — Codex** | Tables d'entités + liens + assets, API CRUD, migration IA des bibles existantes, éditeur auteur (liste + fiche d'entité) | Une bible existante convertie en codex, validée par l'auteur |
| **R2 — MJ v2** | `scene_update` (tool use), contexte de scène, mémoire par chapitres, routage Haiku/Sonnet, suppression KV/relance | Une partie jouable en curl avec scènes structurées ; mesure du coût par tour avant/après |
| **R3 — Écran de scène** | Scène illustrée, hotspots, choix, panneau de narration, dés, Souffle | Une session complète jouable au clic |
| **R4 — Menu de jeu** | Carte (marqueurs, brouillard, voyage), Quêtes, Inventaire, Personnage, Chroniques | Les onglets de la référence fonctionnent |
| **R5 — Atelier auteur** | Éditeur de carte, galerie d'assets, génération optionnelle, boîte canon, « Jouer ici », thème par univers | Un auteur monte un univers jouable sans toucher au Markdown |
| **R6 — Finitions** | Ambiance sonore, transitions, clavier/manette, mobile, PWA | — |

R1 et R2 se recouvrent peu : ils peuvent avancer en parallèle une fois le schéma du codex figé.

---

## 8. Décisions à prendre

1. **Direction artistique** : garder « Dark Fantasy Cosmique » (violet/cyan), passer à la DA de la référence (brun, parchemin, or), ou adopter le **thème par univers** (recommandé, avec parchemin/or par défaut) ?
2. **Framework du nouveau front** : Svelte 5 (recommandé : léger, réactif, adapté à une UI de jeu) ou Preact.
3. **Images** : uniquement fournies par l'auteur en V1, ou génération IA dès R5 (coût par image, mais une seule fois par entité) ?
4. **Ancien front** : conservé derrière `/legacy` le temps de la transition, ou coupé dès que R3 est jouable ?
