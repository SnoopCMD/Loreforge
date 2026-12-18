# Loreforge

Plateforme de sessions JDR narrées par IA sur univers d'auteurs.
Voir [SPEC-loreforge.md](SPEC-loreforge.md) pour la spécification complète.

**Stack** : Cloudflare Workers + Hono + D1 + KV + R2 + Durable Objects + Vectorize, Anthropic Messages API (SSE).

## Structure

```
apps/api/          Worker API (Hono) + assets statiques
  migrations/      Migrations D1
  src/             Code du Worker
  test/            Tests (vitest + @cloudflare/vitest-pool-workers)
  public/          Front actuel (servi sur /) ; public/v2/ = build de apps/web (ignoré par git)
apps/web/          Nouveau front de la refonte (Svelte 5 + Vite), servi sous /v2/
  src/lib/theme/   Design system : tokens (thème principal) + thème d'univers
  src/lib/ui/      Composants de base (Panel, TabBar, Button…)
packages/core/     Logique sans DOM partagée (labels, SSE, transport)
docs/              Audit et plan de refonte (REFONTE-audit.md)
```

## Démarrage

```sh
npm install
npm run dev            # wrangler dev sur http://localhost:8787 (nécessite `wrangler login` : binding AI distant)
npm run build:web      # construit apps/web dans apps/api/public/v2 → http://localhost:8787/v2/
npm run dev:web        # ou : Vite en direct sur http://localhost:5173/v2/ (API proxifiée vers :8787)
```

La v2 est une application installable (PWA, portée `/v2/`) : manifeste et
icônes dans `apps/web/public/`, service worker dans `apps/web/sw/sw.ts`
(transpilé au build en `/v2/sw.js`, avec la liste des fichiers à pré-cacher).
Sur Android/Chrome, le menu Compte et l'accueil proposent « Installer » ; sur
iPhone, une notice explique « Partager → Sur l'écran d'accueil ». Hors ligne,
la coque et les dernières réponses d'API lues restent consultables.

Chaque partie a son livre (`#/partie/:id/livre`) : des chapitres romancés,
écrits par le MJ depuis les échanges d'origine (jamais purgés). Un chapitre
n'est pas un acte : l'acte borne la mémoire du MJ, le chapitre borne le récit
(table `session_chapters`). On clôt un chapitre en jeu (bouton, ou suggestion à
chaque fin de scène), ou après coup en mode « Découper », où le MJ peut
proposer un découpage de toute une partie déjà jouée.
L'hôte peut créer un lien de lecture public (`#/livre/:jeton`, table
`book_shares`, révocable) qui montre les chapitres écrits sans compte ; le
livre s'exporte aussi en Markdown ou s'imprime (et donc en PDF), un chapitre
par page.

Une partie peut avoir une suite (« Jouer la suite », `sequel_of` dans
`POST /api/sessions`) : même univers, même personnage et même format. La suite
hérite d'un récapitulatif de la partie d'origine (résumé ou actes, faits,
quêtes, dernière scène), figé dans son prompt système. Elle reprend aussi les
quêtes ouvertes et le sac. Si l'épisode a un livre, ce récapitulatif est
rédigé d'après ses chapitres en un seul appel au modèle à la création de la
suite, puis mémorisé ; le livre entier n'est jamais envoyé à chaque tour. Les
pistes de fil rouge d'une suite prolongent l'épisode précédent. Les livres
forment une saga : les chapitres se numérotent d'un tome à l'autre, on passe
d'un tome au suivant, et le premier chapitre d'une suite enchaîne sur la fin
du tome précédent.
En cours de partie, l'hôte oriente le MJ depuis l'onglet « Mise en scène » du
menu (`POST /api/sessions/:id/direction`) : il peut ajouter un événement à
faire advenir ou revoir le fil rouge. Ces consignes passent par le contexte du
tour et jamais par le prompt système, donc le cache tient.
Le MJ peut enfin proposer, rarement, un choix décisif (`pivot` dans
`scene_update`) qui s'affiche en cartes. Le serveur le rabat en options
ordinaires s'il revient moins de 8 tours après le précédent, ou à une table.
La fiche du codex du personnage joueur (retrouvée par son nom) passe dans le
contexte de chaque tour et fait foi sur ses pouvoirs : la fiche de personnage,
elle, est figée à la création de la partie. Le DO relit le codex au plus toutes
les minutes. Les images des fiches sont décrites par le modèle (migration
0022), à l'envoi d'une image et, pour celles qui n'ont pas encore de
description, à la création d'une partie ; le MJ lit ces descriptions dans les
fiches.

Sans connexion Cloudflare, `npx wrangler dev -c apps/api/wrangler.test.jsonc`
sert l'API et les deux fronts sans les bindings distants (pas de RAG ni d'IA
Workers). La vitrine du design system est sur `/v2/#/design`.

Au premier lancement, appliquer les migrations sur la base locale :

```sh
npm run db:migrate:local -w @loreforge/api
```

### Tester le flux d'auth en local

```sh
curl -X POST http://localhost:8787/api/auth/magic-link \
  -H 'content-type: application/json' -d '{"email":"vous@exemple.com"}'
# → { "ok": true, "dev_link": "http://localhost:8787/api/auth/callback?token=..." }

curl -i "<dev_link>"                       # → 302 + cookie lf_session
curl http://localhost:8787/api/auth/me -H 'cookie: lf_session=<token>'
```

En `ENVIRONMENT=development`, le lien magique est renvoyé dans la réponse
(`dev_link`) au lieu d'être envoyé par email. En production, il part dans les
logs du Worker (fournisseur d'email à brancher plus tard).

### Importer une bible (M1)

```sh
# JSON
curl -X POST http://localhost:8787/api/bibles \
  -H 'content-type: application/json' -H 'cookie: lf_session=<token>' \
  -d '{"markdown":"# Mon Univers\n\nLore..."}'

# ou multipart (fichier .md)
curl -X POST http://localhost:8787/api/bibles \
  -H 'cookie: lf_session=<token>' -F file=@ma-bible.md

curl http://localhost:8787/api/bibles -H 'cookie: lf_session=<token>'        # liste
curl http://localhost:8787/api/bibles/<id> -H 'cookie: lf_session=<token>'   # détail
curl -X PATCH http://localhost:8787/api/bibles/<id> \
  -H 'content-type: application/json' -H 'cookie: lf_session=<token>' \
  -d '{"canon_md":"# Mon Univers\n\nÉdité.","tone_profile":{"registre":"sombre"}}'
```

Le Markdown importé est normalisé (`canon_md` : titres ATX, un seul H1,
lignes vides compactées) ; le fichier brut est conservé dans R2
(`bibles/<id>/source.md`).

### Indice de Richesse (M2)

```sh
curl -X POST http://localhost:8787/api/bibles/<id>/analyze -H 'cookie: lf_session=<token>'
# → 202 { "ok": true, "status": "analyzing" }   (503 si ANTHROPIC_API_KEY absent)

curl http://localhost:8787/api/bibles/<id>/richness -H 'cookie: lf_session=<token>'
# → { "status": "analyzing" } puis
# → { "status": "analyzed", "scores": {...}, "global": 6, "gaps": [...], "computed_at": ... }
```

L'analyse appelle l'API Anthropic (`claude-opus-4-8`, sortie JSON strict via
structured outputs) en tâche de fond (`waitUntil`) ; le client poll `/richness`.
La clé API est un secret Worker :

```sh
# local : créer apps/api/.dev.vars avec  ANTHROPIC_API_KEY=sk-ant-...
npx wrangler secret put ANTHROPIC_API_KEY   # production
```

L'interface (servie sur `/`) affiche le radar 5 axes et les zones floues.

#### Combler une zone floue

Une lacune se comble en RÉÉCRIVANT les sections qu'elle touche, jamais en
empilant un paragraphe de plus à leur suite : la réponse de l'auteur est fondue
dans le texte existant, à l'endroit qui la porte.

```sh
# 1. proposer — le modèle reçoit le corps intégral des sections candidates
#    et en renvoie la version réécrite. Rien n'est écrit.
curl -X POST http://localhost:8787/api/bibles/<id>/gaps/<gapId>/fill \
  -H 'content-type: application/json' -H 'cookie: lf_session=<token>' \
  -d '{"answer":"Pas de stockage : tout dépend de l’endurance du lanceur."}'
# → { "summary": "…", "edits": [ { "section_id", "title", "content_md",
#                                  "previous_md", "mode": "rewrite" } ] }
# (modèle indisponible → "degraded": true et mode "append" : la réponse est
#  proposée en fin de section plutôt que perdue)

# 2. appliquer — le corps relu par l'auteur REMPLACE celui de la section ;
#    le canon est régénéré, réindexé, et la lacune passe à comblée.
curl -X POST http://localhost:8787/api/bibles/<id>/gaps/<gapId>/apply \
  -H 'content-type: application/json' -H 'cookie: lf_session=<token>' \
  -d '{"edits":[{"section_id":"<sec>","content_md":"…"}]}'
```

`PATCH /api/bibles/<id>/gaps/<gapId>` `{ "resolved": false }` rouvre une lacune
marquée comblée à tort (le drapeau seul ; le texte déjà écrit reste).

### Boucle canon : une invention acceptée entre dans le texte

Même principe pour la canonisation. Accepter une proposition ne recopie plus
son texte en fin de section derrière un « Canonisé en session : » — un bloc à
part, souvent posé loin de la note qu'il venait justement combler. L'élément
est **tissé** : le modèle réécrit les sections qu'il touche pour l'y fondre, et
tranche sur place les notes ouvertes (« À développer… », « Piste… ») auxquelles
il répond.

Comme le tissage réécrit du texte existant, il passe par une relecture — même
contrat que les zones floues : le serveur propose, l'auteur tranche.

```sh
# 1. proposer — la réécriture des sections concernées. Rien n'est écrit, la
#    proposition reste à trancher. { content_md } si l'auteur l'a éditée.
curl -X POST http://localhost:8787/api/bibles/<id>/proposals/<pid>/weave \
  -H 'content-type: application/json' -H 'cookie: lf_session=<token>' -d '{}'
# → { "summary": "…", "edits": [ { "section_id", "title", "content_md",
#                                  "previous_md", "mode": "rewrite" } ] }
# (modèle indisponible → "degraded": true et mode "append")

# 2. canoniser — les corps relus par l'auteur remplacent ceux des sections.
curl -X POST http://localhost:8787/api/bibles/<id>/proposals/<pid> \
  -H 'content-type: application/json' -H 'cookie: lf_session=<token>' \
  -d '{"action":"accept","edits":[{"section_id":"<sec>","content_md":"…"}]}'
# → { "proposal": {...}, "canon_md": "…",
#     "woven": { "summary": "…", "sections": ["Géographie & lieux"] } }
```

`edits` est facultatif : un `accept` sans lui (appel direct de l'API) tisse
côté serveur, sans relecture. `woven` dit dans quelle(s) section(s) l'élément a
été fondu — l'interface l'affiche sous la proposition, sans quoi la
modification serait invisible. `woven: null` signale le repli (modèle
indisponible, ou réécriture refusée par les garde-fous) : l'ancien chemin
s'applique alors, ajout marqué en fin de section de l'axe, ou section
« Canonisé en session » si celle de l'axe a été supprimée. Une acceptation ne
perd jamais son texte.

La mécanique commune aux deux flux — choix des sections candidates, appel du
modèle, validation de la sortie, garde-fous anti-perte et validation des corps
relus — vit dans `apps/api/src/bibles/weave.ts` ; chaque flux n'apporte que son
cadrage. Côté interface, les deux relectures partagent la même fabrique de
cartes (`renderWeaveCards`).

### Session d'écriture assistée

Depuis le détail d'une bible, le bouton **✍️ Session d'écriture** ouvre un
atelier : une discussion avec l'IA où jeter ses idées en vrac. Le partenaire
d'écriture reformule, questionne et relie au canon ; il n'écrit jamais dans la
bible de lui-même.

```sh
POST   /api/bibles/<id>/writing                     # ouvre un fil
GET    /api/bibles/<id>/writing                     # liste les fils
GET    /api/bibles/<id>/writing/<wid>               # le fil complet
DELETE /api/bibles/<id>/writing/<wid>
POST   /api/bibles/<id>/writing/<wid>/message       # { text } → SSE (delta/done/error)
POST   /api/bibles/<id>/writing/<wid>/integrate     # relit le fil → { summary, entries[] }
POST   /api/bibles/<id>/writing/<wid>/apply         # { entries } → écrit dans les sections
```

`integrate` n'écrit rien : il propose des blocs (`section_id`, `title`,
`content_md`) que l'auteur relit, corrige et réaffecte dans la modale. `apply`
les ajoute **à la fin** des sections visées (jamais d'écrasement ; une
`section_id` vide crée une section), régénère `canon_md` et relance
l'indexation RAG — même chemin que l'éditeur et la boucle canon.

### Actes d'une session (M7)

Une partie longue perdait son passé : la fenêtre de contexte s'arrête aux
derniers tours, et au-delà seuls les faits établis survivaient. Pire, dès que
cette fenêtre se mettait à glisser, le préfixe envoyé au modèle changeait à
chaque tour et le cache de prompt décrochait.

Un **acte** borne la mémoire narrative. À sa clôture, l'historique est remplacé
par une fiche de mémoire dense, la fenêtre repart de zéro, et ce bloc de
résumés devient l'ancre de cache de l'acte suivant — le préfixe ne bouge plus
jusqu'à la clôture suivante.

```sh
POST /api/sessions/<id>/acts/close            # clôt l'acte courant (idempotent)
GET  /api/sessions/<id>/acts                  # les actes clos et leurs résumés
POST /api/sessions/<id>/acts/<n>/narrate      # écrit le récit destiné au joueur
GET  /api/sessions/<id>/acts/<n>/audio        # ce récit, lu (R2, généré une fois)
```

Trois déclencheurs de clôture, par priorité : le joueur ; une proposition
quand le MJ émet `<scene_break/>` passé 20 tours ; la clôture forcée à 35
tours — cette dernière garantit qu'on n'atteint jamais la fenêtre de contexte.

Deux résumés à ne jamais confondre : `context_summary_md` s'adresse au modèle,
est relu à chaque tour des actes suivants et est plafonné à 2 000 caractères ;
`narrated_summary_md` s'adresse au joueur, est de la prose, et n'est généré
qu'à la demande.

### Table partagée (M8)

Une session peut réunir plusieurs joueurs. Il n'y a PAS deux moteurs : le solo
est une table d'un joueur, et `mode` ne pilote que trois choses — la politique
de tour (résolution immédiate en solo), l'interface (ni lobby ni rail) et les
permissions (pas de rôle d'hôte à faire respecter).

Le mode se choisit à l'embarquement (« Solo » / « À plusieurs »), mémorisé par
bible : une table part alors dans son lobby au lieu de la mise en place. Les
invités arrivent par le lien de l'hôte, ou par « Rejoindre une table » depuis
l'accueil s'ils n'ont que le code.

Depuis le lobby, « Créer un personnage » ouvre la forge **de la table**
(`#/session/<id>/forge`) : mêmes champs, même relecture, mais elle ramène à la
table et prend le siège dans la foulée. L'embarquement, lui, reste fermé à qui
n'est pas l'auteur de la bible — c'est une création de session, pas de fiche.

```sh
POST   /api/sessions                          # { mode: "solo" | "table" }
POST   /api/sessions/<id>/invite              # (hôte) → { code, expires_at }
POST   /api/sessions/join                     # { code } → rejoint la table
GET    /api/sessions/<id>/members             # qui est là, avec quel personnage
PUT    /api/sessions/<id>/members/me          # { character_id } — je m'assois
DELETE /api/sessions/<id>/members/<userId>    # (hôte, ou soi-même)
POST   /api/sessions/<id>/trame/suggest       # (hôte) deux fils rouges proposés
POST   /api/sessions/<id>/start               # (hôte) lance depuis le lobby
POST   /api/sessions/<id>/turn/resolve        # (hôte) force la résolution
GET    /api/sessions/<id>/ws                  # la table en direct (WebSocket)
```

L'accès passe par `session_members`, jamais par la propriété : `user_id` reste
l'AUTEUR de la partie, à qui reviennent les propositions de canon. Le WebSocket
utilise l'API d'hibernation (une partie reste ouverte des heures) et
s'authentifie **à l'upgrade** — aucun message entrant ne peut redire qui l'on
est.

Les personnages appartiennent à la **bible**, pas au joueur : `GET
/api/characters?bible_id=` rend toutes les fiches de l'univers (canon d'abord,
puis les miennes — signalées par `mine` —, puis celles des autres), et l'accès
est gardé en amont par l'appartenance. Filtrer par `user_id` donnait à l'hôte et
à l'invité deux listes disjointes du même univers : chacun croyait jouer dans sa
copie. On incarne la fiche d'un autre, on ne la réécrit pas — l'édition reste à
son auteur.

Le **siège est exclusif** : deux joueurs sur la même fiche partageraient un seul
Souffle et un seul jeu d'acquis, puisque l'état est indexé par `character_id`
(`409 character_taken`). Et la prise de place **notifie le moteur** : une table
naît dans son lobby, AVANT que quiconque soit assis, donc le Durable Object
apprend qui incarne qui au moment du choix, pas à l'init. Les fiches, elles, sont
relues depuis D1 à chaque tour et voyagent dans `[CONTEXTE DU TOUR]` — jamais
dans le prompt système, qui est le préfixe mis en cache et doit rester identique
à l'octet près alors que les joueurs vont et viennent.

Le Souffle, les compétences et les jets appartiennent à un `character_id` ;
seuls les faits établis et le compteur de tours restent collectifs.

**Sièges (multi M1).** Chaque personnage assis reçoit une clé stable `J1`…`J8`
(`src/sessions/seats.ts`), persistée dans le DO. Le MJ lit « [J2] Mira » dans
le contexte du tour et devant chaque action, et désigne les personnages par
leur siège dans `scene_update` (énumération fixe du schéma, compatible avec le
cache). Le serveur traduit en `character_id` ; les joueurs ne voient jamais
les sièges : options, jet et patch de la scène portent `character` (nom) et
`character_id`. Le régime de tour est choisi par le MJ via
`patch.turn_mode` / `patch.turn_order` (sièges) : `simultaneous` pour le
dialogue et l'exploration, `sequential` pour le combat.

**Un seul canal (multi M1).** À une table, `POST /turn`, `/setup` et
`/turn/resolve` ne streament plus : ils rendent `202` (`waiting`, `queued` ou
`resolving`) et TOUT le tour (narration, jets, scène, `done`, `error`) part par
WebSocket, à tout le monde, auteur compris. Chaque event porte `seq` et
`epoch` ; un socket qui revient passe `?since=epoch:seq` et reçoit la suite
(précédée de `resumed`), sinon un `state` complet suivi du tour en cours.
`/state` donne `cursor`, `seats`, `resolving` et `me` (rôle et personnage du
membre qui regarde). Un tour raté remet ses actions en attente. Le solo garde
son flux SSE, inchangé.

Chaque tour se termine sur un bloc d'options **par personnage** (`Mira :` puis
ses puces) : chacun ne reçoit que le sien, et le bloc entier quitte la prose.
Un `202` dit toujours ce qu'il attend — `il_manque_des_joueurs` avec les noms,
ou `narration_en_cours` avec l'âge du verrou.

En simultané, le tour part quand tous les joueurs connectés ont soumis, ou sur
forçage de l'hôte — un bouton « Résoudre sans attendre » apparaît au-dessus de
la saisie dès qu'une action attend un retardataire. **Aucun délai ne résout à
la place de la table** : un chronomètre de 90 s le faisait, et le MJ narrait
sans les réponses de joueurs encore en train d'écrire. En séquentiel,
une action hors tour est refusée — jamais mise en file.

## Qualité

```sh
npm run typecheck      # tsc --noEmit
npm test               # vitest (unitaires + intégration D1)
npm run build:check -w @loreforge/api   # wrangler deploy --dry-run
```

## Déploiement

1. `wrangler d1 create loreforge-db` puis reporter le `database_id` dans
   `apps/api/wrangler.jsonc`.
2. `wrangler r2 bucket create loreforge-files`
3. `npm run db:migrate:remote -w @loreforge/api`
4. `npm run deploy`

La CI (GitHub Actions) exécute typecheck + tests + dry-run sur chaque PR.
Le job `deploy` s'active avec la variable de dépôt `ENABLE_DEPLOY=true` et les
secrets `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`.

## Modèles

| Usage | Modèle |
|---|---|
| Narration, résumés, fiches lore, jets | `claude-sonnet-5` |
| Indice de Richesse (`analyze`) | `claude-opus-4-8` |
| Tableaux de références (moodboards) | `claude-opus-5` |

Les deux derniers diffèrent aujourd'hui sans raison documentée — à trancher
avant d'ajouter des appels sur l'un ou l'autre chemin.

## Milestones

- [x] **M0 — Socle** : monorepo wrangler, Hono, migrations D1, auth magic-link, CI
- [x] **M1 — Bibles** : import Markdown → `canon_md`, stockage R2
- [x] **M2 — Richesse** : endpoint analyze, JSON strict, radar UI
- [x] **M3 — Moteur** : DO GameSession, SSE, d6 serveur, Souffle
- [x] **M4 — UI de session**
- [x] **M5 — Boucle canon**
- [x] **M6 — RAG (Vectorize)**
- [x] **M7 — Actes** : fenêtre de contexte bornée, résumés de mémoire, récits narrés + audio
- [x] **M8 — Table partagée** : membres, WebSocket, état par joueur, lobby, régimes de tour
