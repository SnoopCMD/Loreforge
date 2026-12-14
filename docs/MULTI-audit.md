# Loreforge — Audit du multijoueur & propositions

> Audit du 14/12/2026 sur `main` @ f1a59c1. Objectif : un mode à plusieurs **propre, fiable et agréable**, construit dans la v2 (Svelte, `apps/web`), sur le moteur v2 (`scene_update`, codex, journal), pour pouvoir couper l'ancien front.

---

## 1. Comment la v1 fonctionne (M8, « Table partagée »)

### Principe : un seul moteur, le solo est une table d'un joueur

- **1 Durable Object = 1 partie.** `game_sessions.mode` vaut `solo` ou `table` et ne pilote que trois choses : la politique de tour, l'interface (lobby, rail de joueurs) et les permissions (hôte).
- **Accès par appartenance** (`session_members`, migration 0012) : `user_id` de la session reste l'**auteur** (à qui reviennent les propositions de canon). Rôles `host` / `player`.
- **Invitations** : code de 8 caractères sans ambiguïté à l'oral (`ABC…23456789`), valable 7 jours, 8 usages, lien ou « Rejoindre une table ».
- **Sièges exclusifs** : un personnage par joueur (`409 character_taken`). Les fiches appartiennent à l'**univers**, pas au joueur : on peut incarner la fiche d'un autre, pas la modifier.
- **État par personnage** : Souffle, compétences, jet en attente et dernier jet sont rangés sous le `character_id`. Les faits établis et le compteur de tours restent communs.
- **Cache de prompt préservé** : les règles de table sont ajoutées une fois au prompt système. Les fiches et l'état de chacun voyagent dans `[CONTEXTE DU TOUR]`, jamais dans le préfixe en cache.

### Cycle d'une partie

```
lobby ──(hôte : start)──▶ setup ──(hôte : réponses)──▶ playing ──(hôte : finish)──▶ finished
  ▲ invitations, sièges, forge de la table          ▲ fil rouge, zones floues
```

Seul l'hôte lance, répond à la mise en place, force un tour, clôt un acte et termine la partie.

### Régimes de tour (choisis par le MJ)

| Régime | Quand | Règle |
|---|---|---|
| `simultaneous` (défaut) | dialogue, exploration | Chacun soumet une action (modifiable tant que le tour n'est pas parti). Le tour part quand **tous les joueurs connectés** ont soumis, ou quand l'hôte force (« Résoudre sans attendre »). **Une seule narration** résout toutes les actions. |
| `sequential` | combat, tension | Le MJ fixe un ordre (`patch.turn_mode` + `turn_order`). Un seul joueur a la main, une action hors tour est **refusée** (jamais mise en file). **Une narration par action.** |

Garde-fous : un verrou de tour persisté (`turn_lock`, périmé au bout de 3 min), une file pour les actions arrivées pendant une narration, et une continuation de jet qui part tout de suite. Les `202` disent ce qu'ils attendent : `il_manque_des_joueurs` avec les noms, ou `narration_en_cours` avec l'âge du verrou.

### Transport

- **L'auteur de l'action** reçoit la narration par **SSE** (réponse à son `POST /turn`).
- **Les autres** la reçoivent par **WebSocket** (API d'hibernation, authentifié à l'upgrade, seul message entrant accepté : `ping`).
- Les events de table sont `state`, `presence`, `member_joined/left/seated`, `session_started`, `turn_mode_changed`, `turn_waiting`, `turn_locked`, `turn_resolving` et `awaiting_player`.
- À la reconnexion, le serveur renvoie un `state` complet, sans rejouer les events manqués.

### Fin de tour par personnage

Le MJ rend un groupe d'options **par personnage**. Chaque joueur ne reçoit que le sien, rattaché par **nom**. En v2, c'est `choices[].character` dans `scene_update`.

---

## 2. Ce qui n'a pas bien marché en v1 (d'après le code et l'historique des correctifs)

L'historique compte **22 commits « Table : … »**, dont la moitié corrigent des défauts trouvés en partie de test. Ils se regroupent en cinq causes.

### 2.1 Deux transports pour un même tour (cause n°1 des bugs)

SSE pour l'un et WebSocket pour les autres font **deux chemins de fin de tour**. Ils ont divergé **trois fois au même endroit** (`178ea3d`) :
- routage des patchs d'état : l'hôte se voyait sommé de lancer les dés d'un autre (`b2a2ae3`) ;
- continuation de jet ;
- fin de tour : le joueur à qui le MJ demandait un jet n'avait pas de bouton, et la table attendait un lancer impossible.

Il fallait aussi maintenir le flux SSE éveillé pendant que le MJ réfléchit (`535e2d1`), sinon la scène 1 était coupée avant d'exister.

### 2.2 Rattachement par nom

Le MJ écrit « Yuna : », alors que la fiche s'appelle « Yuna Thao ». Avec un rattachement strict, **personne ne recevait ses options** et chacun lisait la liste de toute la table (`499bba9`). Il a fallu tolérer l'abrégé et le prénom, ignorer les surnoms, et renoncer quand deux personnages partagent un prénom. Le même rattachement par nom sert à l'ordre de tour (`sameName`), au Souffle, aux compétences et aux jets. Ça reste fragile par construction.

### 2.3 Le rythme : attendre le plus lent, puis attendre le MJ

- **Simultané** : une minuterie de 90 s résolvait sans les joueurs encore en train d'écrire, d'où sa suppression (`f7d91ee`). Aujourd'hui on attend **tout le monde, sans limite**. Un joueur parti prendre un café gèle la table jusqu'à ce que l'hôte force.
- **Séquentiel** : **un appel au MJ par action**. Pour une ronde de combat à 4, ça fait 4 générations de 8 à 15 s chacune, soit environ 1 minute pendant laquelle 3 joueurs sur 4 regardent. Ça coûte aussi 4 tours au lieu d'un (~0,022 $ chacun).
- **Un seul jet par tour** (`roll` : zéro ou un élément) : quand deux personnages doivent lancer, le second attend un tour de plus.
- Pendant l'attente, il n'y a **rien à faire** : pas de discussion entre joueurs, pas de « Mira écrit… », pas de vue des actions déjà posées par les autres, seulement des pastilles « prêt ».

### 2.4 La présence et le mobile

- Un téléphone qui se verrouille ferme le socket. Le joueur est alors « parti », et puisque la présence décide de qui l'on attend, la table résout sans lui… ou l'attend s'il revient. Le comportement dépend du moment où il revient.
- Sans aucun socket ouvert, on retombe sur la liste des membres (`stillAwaited`). C'est cohérent, mais illisible pour les joueurs.
- La reconnexion n'a pas de rattrapage : il faut recharger `/state`.
- La présence est mal affichée : liseré d'un pixel (`b2a2ae3`), bandeau hors écran (`f7d91ee`).

### 2.5 L'interface v1

Le front monolithique (`app.js`, 6 100 lignes) n'a pas de test. La socket mourait au lancement parce que `showScreen` la fermait (`e3099f6`). Chaque invité voyait la fiche de l'hôte, parce que les champs de tête de `/state` sont ceux du personnage de session.

---

## 3. Où en est la v2 aujourd'hui vis-à-vis du multi

| Brique | État en v2 | Conséquence pour le multi |
|---|---|---|
| Moteur de tour, verrou, régimes, membres, invitations, WebSocket | ✅ Dans le DO, partagé, **testé** (`table-partagee.test.ts`, `session-ws.test.ts`, `session-members.test.ts`) | Le socle serveur est réutilisable. |
| `scene_update` structuré | ✅ `choices[]` par personnage, `patch.turn_mode` / `turn_order`, `character` sur Souffle, compétences et jet | Le rattachement passe encore **par le nom**. |
| Écran de scène, menu, carte, journal, dés | ✅ Solo seulement. `Play.svelte` renvoie toute table vers l'ancien front (« Ouvrir la table »). | Tout le parcours multi est encore en v1 : lobby, rejoindre, forge de table, scène. |
| Conversations PNJ (`talk`) | ❌ **Désactivées à une table** (`do.ts#turn` : `talk = null`) | Une des meilleures mécaniques de la v2 manque en multi. |
| Journal / inventaire | Un seul journal **par partie**. Inventaire de départ tiré de **la fiche de session** (`meta.characterSheet`, donc celle de l'hôte, ou rien à une table). | Les invités n'ont pas d'inventaire à eux. |
| Lieu de scène | **Un seul** `location` / `present` / `hotspots` par tour | Le groupe ne peut pas se séparer (acceptable, voir §5). |
| `game.svelte.ts` | Un seul flux SSE, pas de WebSocket, pas de notion de « mon personnage » parmi plusieurs | Le store de partie est à étendre. |

En résumé, **le serveur est à environ 70 % prêt, le front v2 à 0 %**, et les défauts de conception de la v1 (deux transports, noms, rythme) sont toujours là côté serveur.

---

## 4. Ce qui est faisable (contraintes techniques)

- **Durable Object + WebSocket d'hibernation** : idéal pour une table. Le DO sérialise les requêtes, une partie peut rester ouverte des heures sans coût d'inactivité, et `storage` permet un journal d'events.
- **Un seul appel MJ pour N actions** est déjà le cas en simultané. C'est le plus économique : 1 tour à ~0,022 $ pour toute la table, plus ~300 à 500 tokens de contexte par fiche, non mis en cache.
- **Cache de prompt** : tout ce qui varie (roster, fiches, état) doit rester **hors** du préfixe. Le schéma de l'outil `scene_update` fait partie du préfixe. Une énumération de clés de siège **fixe** (`J1`…`J6`) y est donc permise, alors qu'une énumération des noms réels ne l'est pas.
- **Latence MJ** : Sonnet 5 en effort low met 8 à 15 s par tour. On ne la réduira pas beaucoup. Il faut donc **la rendre vivante** (stream partagé, activité des autres) plutôt que la subir.
- **Alarme DO** : elle peut servir à un minuteur doux ou à des relances, maintenant que le handler inerte est en place.
- **Resend** est déjà branché : notifier « c'est à toi » par mail est faisable pour un mode asynchrone.

---

## 5. Propositions

### 5.1 Principes communs (à faire quel que soit le scénario)

1. **Un seul transport.** Tout le monde, auteur de l'action compris, reçoit le tour par **WebSocket**. `POST /turn` devient un simple dépôt (`202`, avec l'état de la table), et il n'y a plus de SSE à une table. Les events sont **numérotés** (`seq`), et les ~200 derniers sont gardés en storage. À la reconnexion, le client envoie `since=seq` et reçoit ce qu'il a manqué, sans recharger. Le solo garde le SSE ou passe au même canal (à trancher, voir §7).
2. **Des clés de siège, pas des noms.** Chaque siège reçoit une clé stable `J1`…`J6`. Le contexte du tour affiche `J2 — Yuna Thao`, et `scene_update` répond avec `character: "J2"` (énumération fixe dans le schéma, donc compatible cache). On supprime `sameName` et le rapprochement par prénom.
3. **Plusieurs jets par tour** : `roll` devient une liste, au plus un jet par personnage. Chacun lance le sien. La continuation part quand tous les jets demandés sont lancés, ou quand l'hôte tranche.
4. **L'état personnel est à chacun** : inventaire de départ tiré **de chaque fiche à l'assise**, objets rattachés à un siège (`patch.items[].character`). Les quêtes, lieux et rencontres restent communs.
5. **Le joueur voit toujours ce qu'on attend** : qui a posé son action (avec son texte, visible des autres), qui écrit, qui est déconnecté, qui a la main.

### 5.2 Le rythme : trois formules possibles

| Formule | Comment | Pour | Contre |
|---|---|---|---|
| **A. Attente pure + forçage** (v1) | On attend tous les présents, l'hôte force. | Simple, rien n'est narré sans le joueur. | Table gelée par un absent, l'hôte joue l'arbitre. |
| **B. Fenêtre douce** *(recommandée)* | Après la 1re action, un compte à rebours visible (60 s par défaut, réglable ou désactivable). Il est **suspendu tant que quelqu'un écrit** (présence « écrit… » par WS). À l'échéance, les absents « restent en retrait » et le MJ le sait. N'importe qui peut cliquer « Prêt, on y va » quand tous les présents ont posé leur action. | Pas de blocage, et on ne coupe personne en pleine phrase (le défaut de la minuterie de 90 s v1). | Un peu plus de logique serveur (alarme + présence de frappe). |
| **C. Vote** | Le tour part à la majorité des « prêt ». | Démocratique. | Lent à 2 joueurs, confus à 5. |

### 5.3 Le combat : des rondes, pas une narration par joueur

On remplace le séquentiel v1 (une génération par action) par une **ronde déclarée** :
1. Le MJ ouvre une ronde (`turn_mode: round`) avec l'ordre d'initiative.
2. **Tous déclarent en même temps**, chacun voit les déclarations des autres arriver en direct et peut se coordonner (« je couvre Mira »). L'ordre sert à la *résolution*, pas à la saisie.
3. **Une seule narration** résout la ronde dans l'ordre d'initiative, avec les jets groupés (§5.1, point 3).

On obtient environ 4 fois moins d'appels et d'attente en combat, et personne ne reste les bras croisés. Le séquentiel strict pourrait rester en option pour les duels ou les scènes à suspense.

### 5.4 Rendre l'attente agréable

- **Narration streamée chez tous en même temps**, avec l'animation des dés visible par la table quand l'un lance (« Yuna lance 3 dés… 5 ! »).
- **Actions des autres visibles** dès qu'elles sont posées (cartes sous la scène, modifiables par leur auteur tant que le tour n'est pas parti).
- **Discussion hors-jeu** (panneau latéral « Table ») pour se mettre d'accord sans polluer l'histoire. Elle n'est jamais envoyée au MJ.
- **Rail des joueurs** : portrait, Souffle, état (prêt, écrit, absent, a la main), fiche au clic.
- **Menu, carte et journal consultables** pendant l'attente (déjà là en solo).
- Sons ou vibration discrets : « c'est à toi », « le MJ a répondu ».

### 5.5 Conversations PNJ à plusieurs

On rouvre `talk` en table. Une conversation est **ouverte à toute la table** : qui veut y entre, les autres voient l'échange. Pendant une conversation, chaque réplique est un **micro-tour immédiat** pour celui qui parle. C'est rapide, et les dialogues ne se prêtent pas à l'attente groupée. Les autres continuent en mode normal, ou le tour groupé attend la fin de la conversation (à trancher).

### 5.6 Lobby, mise en place et fin de partie en v2

- **Page de table** `#/table/:id` : code et lien à partager, sièges (portraits), « Créer un personnage » (le `Creator.svelte` existant, en mode table), choix du fil rouge par l'hôte (déjà en API : `trame/suggest`), puis « Lancer ».
- **Mise en place partagée** : les questions de zones floues sont **réparties entre les joueurs** (chacun répond à la sienne) au lieu d'être réservées à l'hôte.
- **Hôte absent** : passation d'hôte automatique au membre le plus ancien encore présent, ou manuelle.
- **Fin** : le résumé et les propositions de canon vont à l'auteur (inchangé). Chaque joueur retrouve son personnage et son histoire dans la page Jouer.

### 5.7 Plus tard, ou en option

- **Mode asynchrone** (jeu par correspondance) : pas de fenêtre, le tour part quand tout le monde a joué, avec une **notification par mail** (Resend) « c'est à toi ». Le DO et l'hibernation s'y prêtent très bien.
- **Spectateurs** (lecture seule, sans siège).
- **Groupe séparé** (lieux différents par joueur) : coûteux (plusieurs scènes, plusieurs écrans) et le MJ le gère mal. **Déconseillé** : le MJ raconte « pendant ce temps » dans la même scène.
- **Voix** : lecture TTS commune déclenchée par l'hôte (Cartesia est déjà là).

---

## 6. Trois scénarios et un découpage

| | Contenu | Effort |
|---|---|---|
| **S1 — Portage fidèle** | Lobby, rejoindre, forge de table et scène multi en v2, sur le moteur actuel inchangé (SSE + WS, noms, séquentiel v1). | Faible. On recopie les défauts de la v1. |
| **S2 — Table vivante** *(recommandé)* | §5.1 entier + fenêtre douce (5.2 B) + rondes (5.3) + attente agréable (5.4) + conversations (5.5) + lobby v2 (5.6). | Moyen. Environ 6 lots. |
| **S3 — S2 + asynchrone** | S2, plus le mode par correspondance avec notifications et les spectateurs. | S2 + 1 à 2 lots. |

Découpage retenu (S2 choisi le 14/12/2026) :

1. ✅ **M1 — Socle temps réel** (fait le 14/12/2026, non poussé) : WebSocket unique, `seq` et rattrapage, clés de siège `J1…J6`, `GameTable` côté client (extension de `game.svelte.ts`). Tests serveur adaptés.
2. **M2 — Table v2** : page de table (code, sièges, forge, fil rouge, lancer), « Rejoindre » v2, mise en place partagée. On retire les liens `legacy`.
3. **M3 — Scène à plusieurs** : rail des joueurs, actions des autres visibles, options par siège, jets multiples, dés visibles par tous, inventaire par personnage.
4. **M4 — Rythme** : fenêtre douce avec présence de frappe, « Prêt, on y va », passation d'hôte.
5. **M5 — Combat en rondes**, puis **conversations PNJ** à plusieurs.
6. **M6 — Confort** : discussion hors-jeu, notifications sonores, partie de test à 2 ou 3 comptes en prod, mesure du coût par tour et par joueur. **On coupe l'ancien front.**

Chaque lot change la boucle de jeu : je préviens avant le push et j'écoute `wrangler tail` pendant les tests.

---

## 7. Décisions à prendre

1. **Scénario** : S1, S2 ou S3 ?
2. **Usage visé** : parties en direct (même pièce ou en vocal) ou aussi à distance, étalées sur plusieurs jours ? Ça décide du mode asynchrone.
3. **Taille de table** : 2 à 4 joueurs (confortable pour le MJ) ou jusqu'à 6 ?
4. **Rythme** : fenêtre douce (B) avec quelle durée par défaut, ou attente pure (A) ?
5. **Solo** : passe-t-il aussi au WebSocket unique (un seul chemin à maintenir), ou garde-t-il le SSE qui marche ?
