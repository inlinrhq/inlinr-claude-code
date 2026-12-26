# Règles propres à inlinr-claude-code

Les règles communes à toutes les apps de Thibault viennent avec le kit commun,
un plugin de son compte Claude chargé dans chaque fil : le socle qu'il
rappelle au début du fil, la skill `socle:rules` pour un sujet (git, PR,
relecture, qualité, textes, CI, Linear, fils, remise en question d'un choix),
`socle:traps` pour les pièges des outils, et les relecteurs communs
(`socle:review-code`, `socle:review-ops`). Là où un fil n'a pas le kit, les
mêmes règles sont dans 7IBO/socle (`kit/floor.md`, `code/`). Ce fichier ne
garde que ce qui est propre à inlinr-claude-code, et gagne là où il en dit
plus ; le CLAUDE.md gagne sur lui. Mémo écrit le 9/12/2026, à la place de la
copie des règles du socle (commit c05cb7c). Chat en français ; commits, PR,
code, commentaires, README et textes du plugin en anglais.

## Ce qui attend Thibault

- La production est `main` : un merge qui touche `plugin/`, `cloud/`,
  `.claude-plugin/` ou `dist/` tourne aussitôt chez les utilisateurs, il
  attend son mot. L'historique de `main` ne se réécrit pas.

## Git

- Identité de commit : `Thibault <71017357+7IBO@users.noreply.github.com>`. Un
  conteneur cloud signe « Claude » par défaut : le hook `SessionStart` de
  `.claude/settings.json` règle l'identité et copie `.githooks/` dans
  `.git/hooks/`, dans le cloud seulement. Sur un PC, une fois par clone : les
  deux `git config`, puis `cp .githooks/* .git/hooks/`. Les squash faits par
  GitHub prennent l'adresse du compte : tant que « Keep my email addresses
  private » n'est pas coché dans les réglages GitHub de Thibault (son geste),
  ils portent son adresse Gmail. Relevé du 24/11 : c'est le cas de tous les
  derniers commits de `main` de ce dépôt public ; ceux des PR portent bien la
  noreply.
- `.githooks/commit-msg` refuse une ligne d'attribution dans un message ;
  l'étape « No attribution » de la CI relit les commits de la PR et refuse une
  branche `claude/`, mais ne lit ni le titre ni le corps de la PR (écart
  au 24/11 : emblem.run et Koleko les lisent quand la PR passe prête).
  Pas de hook `pre-push` ici : `main` étant en production, tout passe par une
  PR. Écart au 24/11 : rien ne l'impose, `main` n'est pas protégée.
- Une branche par ticket : le `gitBranchName` de Linear, sans le changer (on
  renomme le ticket avant), partie du dernier `origin/main`. Jamais de push
  forcé sur `main`, jamais de réécriture d'une branche partagée.
- Une branche fusionnée est supprimée : « Automatically delete head
  branches » coché dans les réglages du dépôt, un geste de Thibault. Relevé
  du 24/11 : 46 branches fusionnées restaient dans les cinq dépôts d'Inlinr.
- Commits en Conventional Commits, en anglais : `type(scope): summary`
  (impératif, minuscules, sans point, 72 caractères au plus), le pourquoi en
  dessous, puis `Refs: THI-NN`. Types : feat, fix, perf, refactor, docs, test,
  build, ci, chore, revert, style ; `!` pour un changement cassant.
- L'id d'un ticket vit dans Linear, la branche, la PR et le message de commit ;
  jamais dans le code, un commentaire, un nom, un test, la doc ou un chemin :
  le pourquoi s'écrit en mots. Aucun contrôle ne le tient ici, il se vérifie
  en relecture.

## Pull requests

1. Ticket Linear prêt : problème, pour qui, proposition, « fait quand »
   vérifiable, mesure après sortie, ce qu'il faudra publier.
2. Branche, PR **en brouillon** dès le premier push : le travail et les
   relectures s'y font. Elle passe prête **une seule fois**, à la fin.
3. Les contrôles de `ci.yml` passent dans la session avant chaque push :
   `node scripts/check-version.mjs`, `bunx tsc --noEmit`, `bun test`,
   `bunx @biomejs/biome@2.5.6 ci .`, et pour un changement de `src/`,
   `bun run build` puis `git diff --exit-code -- dist/ plugin/dist/ cloud/dist/` une fois
   le bundle commité.
4. Deux relectures indépendantes (plus bas), chaque remarque corrigée ou
   répondue dans le corps. Une seule suffit pour une PR de moins de 200 lignes
   changées qui ne touche ni à la sécurité ni à ce qui quitte la machine, et
   pour une PR de docs seules.
5. Merge en squash quand la CI est verte, sans conflit ni remarque ouverte,
   sous une seule forme : en titre, celui de la PR suivi de son numéro
   (`type(scope): summary (THI-NN) (#N)`) ; en message, son Summary en
   quelques lignes, puis `Refs: THI-NN` (une PR sans ticket garde le titre et
   le numéro, sans cette ligne). Jamais le message par défaut de GitHub ni de
   trailer. Une PR dont la base a bougé depuis sa dernière CI est mise à
   jour avant. Ticket en Done ; ce qui reste à publier est écrit.
6. Un fil qui s'arrête laisse une note de passation en commentaire du ticket
   (fait, reste, prochaine action, qui la porte).

Titre : `type(scope): summary (THI-NN)`, en anglais, 100 caractères au plus
hors le numéro de PR que le squash ajoute ; il devient le commit sur `main`.
Corps : [.github/pull_request_template.md](../.github/pull_request_template.md).
Verification dit ce qui a tourné, ce que ça a donné et ce que les relectures
ont changé. Deployment dit « none », ou la sortie : la version, et si
inlinr-web doit sortir avant. Le corps s'écrit avec `update_diff` du connecteur Linear : `gh api` remet le pied d'attribution (`socle:traps`).

`main` est protégée là où un merge livre : PR obligatoire, squash seul,
contrôle de CI requis (modèle : `.github/rulesets/main.json` de Koleko).
Au 24/11, ce dépôt ne l'a pas,
alors qu'un merge sur `main` part chez les utilisateurs.
Les réglages du dépôt prennent le titre et le message de squash de la PR,
suppriment la branche au merge et coupent le commit de fusion et le rebase.
Ce sont des réglages de Thibault : une session ne les change pas elle-même.

## Relecture

Les relecteurs sont les agents de `.claude/agents/` : ils n'ont pas écrit le
changement et reçoivent le numéro de PR, le ticket et le diff, **jamais le
récit de l'auteur**. Quand un seul suffit, c'est le premier de la ligne.

| La PR touche | Relecteurs |
|---|---|
| Lecture des transcriptions et des sessions, synchro, commandes, positions de lecture | code, deux fois : justesse et cas limites, puis charge (durée d'une synchro dans un hook, taille des fichiers lus, lots envoyés) |
| Workflow, hooks écrits sur la machine (`setup`), jeton et `config.toml`, `plugin/` et ses manifestes, ce qui quitte la machine | code + ops |
| Docs ou outillage seuls | code, une fois (étape 4 du cycle) : les faits et commandes, et l'effet sur les autres règles |

- **Code** : justesse (vide, null, cas limites, deux synchros en même temps,
  une ligne coupée, un total de tokens compté deux fois) ; rien de lu ni
  d'envoyé sans borne ; sécurité (adresse d'API qu'un dépôt peut régler,
  jeton, chemin personnel ou contenu d'une transcription dans un log, un
  signalement ou un test) ; coût (durée d'une synchro) ; le contrat avec le
  serveur.
- **Ops** : ce qu'un merge fait chez chaque utilisateur (la place de marché,
  qui lit `.claude-plugin/`, `plugin/` et `cloud/` ; `dist/` de `main`), l'ordre avec inlinr-web, le retour arrière, les hooks
  écrits dans les réglages de la machine, ce que `plugin/` contient.

Les remarques vont dans la section Reviews du corps (rôle, commit lu, la plus
grave d'abord, chacune avec sa réponse : corrigée, avec le commit, ou pourquoi
pas), jamais en commentaire GitHub : l'outil y ajoute une ligne d'attribution
qu'on ne peut pas retirer. Après les corrections, un relecteur vérifie les
corrections seules.

**Refusent une PR** : un secret, un id de ticket dans le code, une attribution
à une IA ; un champ du contrat changé sans que le serveur l'accepte déjà ni
ordre de sortie écrit ; une donnée nouvelle qui quitte la machine sans que le
README le dise (« What gets sent »), ou un service nouveau qui reçoit des
données personnelles sans être nommé dans la politique de confidentialité
d'inlinr.com ; un contrôle contourné (règle désactivée, test sauté).

## Qualité du code

- TypeScript strict ; pas de `any` sans commentaire qui dit pourquoi. Biome
  formate et vérifie en CI, on ne se bat pas contre lui. Une règle qui revient
  en relecture devient un contrôle, pas une phrase de plus dans le CLAUDE.md.
- Un module par sujet dans `src/`, son test à côté, un dossier dès trois
  modules (`commands/`, `agents/`).
- Dépendances à leur dernière version stable, vérifiées une fois par mois et
  tout de suite pour une faille. Pas de bot de mise à jour.
  La passe se fait depuis inlinr-web, avec sa skill `deps`
  (`.claude/skills/deps`, section « The plugins ») : ce dépôt n'en a pas de
  copie (tranché le 02/12, Thibault peut le rouvrir).
- Une règle ou un contrat qui change met à jour, dans la même PR, le CLAUDE.md
  et le README (commandes, « What gets sent », dépannage).

## Textes

Les règles d'écriture communes (`socle:rules`, textes) valent pour le README,
les textes du plugin (commandes, skills, notice de session), les commits, les
PR et les tickets. Une promesse se dit une fois et se vérifie dans le code :
ce que le README dit envoyer ou ne jamais envoyer est ce que le plugin fait.
Aucun contrôle ne tient ces règles ici : elles se vérifient en relecture.

## CI et sorties

- Le dépôt est public : ses minutes GitHub Actions ne sont pas comptées dans
  le budget de l'organisation (3 000 par mois, pour inlinr-web).
- La CI (`ci.yml`) tourne sur les PR seulement, en un seul job, jamais sur un
  push vers `main` : `main` n'est vérifié que par la PR. Elle tourne à chaque
  push sur une PR, brouillon compris (ni filtre sur les brouillons ni
  `timeout-minutes` ; un push annule le run en cours). `strip-credit.yml`
  part aussi, brouillon compris, quand le corps porte un crédit. Aucune
  tâche planifiée dans GitHub Actions.
- Chaque job a un `timeout-minutes`, pour qu'un test bloqué ne brûle pas
  les 6 heures par défaut : c'est l'écart au 24/11 dit plus haut (`ci.yml` ; `strip-credit.yml`
  a le sien).
- Un job qui tient un jeton de publication fige ses outils : les actions
  par leur commit, la version de bun ou de Go, les outils de publication par
  le lockfile. Sans objet ici tant qu'aucun
  workflow ne tient de jeton de publication : la sortie est un merge.
- Il n'y a ni workflow de release ni tag : **un merge sur `main` est la
  sortie**. La place de marché sert `plugin/` de `main` (`autoUpdate`), et les
  hooks de dépôt d'avant la 0.8.1 téléchargent `dist/index.js` de `main`.
- Une sortie : changer `src/`, lancer `bun run build`, monter la version aux
  quatre endroits que `scripts/check-version.mjs` compare, décrire la sortie
  dans la PR. Une PR qui ne veut rien sortir ne touche ni à `src/`, ni à
  `plugin/`, ni à `cloud/`, ni à `.claude-plugin/`, ni à `dist/`, ni à la
  version.
- Une sortie ne se rappelle pas. Le retour arrière est une version de plus (un
  revert mergé, le bundle reconstruit, un numéro au-dessus). Jamais un merge
  pour « voir » un changement ; deux sorties par jour au plus, la seconde pour
  un correctif.
- L'ordre entre les dépôts : un champ que le serveur n'accepte pas encore sort
  d'abord dans inlinr-web. `cloud/` change avec sa copie d'inlinr-web.

## Appels à inlinr.com et erreurs

Le plugin n'appelle que `https://inlinr.com` (`trustedApiUrl`) : flux
d'appareil, envoi des beats, révocation, total du jour, signalement d'erreurs.

- **Un délai à chaque appel**, dans les options du fetch
  (`signal: AbortSignal.timeout(ms)`, comme `checkToken`), jamais dans un
  `new Request`. Écart au 24/11 : le flux d'appareil, l'envoi des beats et la
  révocation (`src/api.ts`) n'ont pas de délai propre ; seul le hook qui lance
  une synchro est borné, à 20 s.
- **On ne relance que ce qui peut passer**, jamais dans la même synchro : un
  envoi qui échoue ne sauve pas les positions de lecture, et la synchro
  suivante relit les mêmes lignes. Écart au 24/11 : un refus du serveur
  (4xx, 400 compris) est rejoué à chaque synchro, alors qu'il ne passera
  jamais.
- **Le serveur n'est pas chargé plus que prévu** : une synchro toutes les
  120 s au plus sur les hooks fréquents, 1 000 beats au plus par requête.
- **Un échec ne casse jamais le tour qu'il mesure** : chaque hook est `async`,
  tout sort en 0 sauf `activate` lancé à la main, une synchro n'affiche rien.
- **Ce qui est stocké survit au code qui l'a écrit** : `claude-code.json`
  (positions de lecture) est écrit par une version et lu par la suivante ;
  `config.toml` est partagé avec la CLI et l'extension, on y change une ligne
  et on garde le reste ; `dist/index.js` de `main` est lu par de vieux hooks.
- **Une erreur arrive à un endroit que quelqu'un lit** :
  `~/.inlinr/claude-code.log`, que `/inlinr:status` montre, et Admin → Errors
  d'inlinr.com, le dossier personnel remplacé par `~`, la même erreur une fois
  par jour au plus. Rien d'une transcription n'y entre, ni le jeton.

## Clés et fuites

- La CI n'a aucun secret. Le jeton d'un appareil (`in_d_…`) vit dans
  `~/.inlinr/config.toml`, partagé avec la CLI ; `INLINR_TOKEN` ne sert qu'à
  une machine sans jeton. Les tests passent par `INLINR_HOME` vers un dossier
  temporaire.
- Un fichier de secrets n'est jamais lu par une IA, quel que soit l'outil
  (Read, `cat`, `grep`) : un `.env`, une clé privée, le `config.toml` d'une
  vraie machine.
- Une clé par usage, avec le droit le plus petit qui suffit. Rotation tout de
  suite quand elle a pu fuiter (affichée dans un journal, une capture, un fil,
  un commit même effacé), partout où elle vit ; l'ancienne est révoquée après.
  Puis lire les journaux du service et écrire ce qui s'est passé dans le ticket.
