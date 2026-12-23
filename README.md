# MemeDrop

MemeDrop est une application Windows reliée à Discord pour envoyer et recevoir des images, sons, vidéos et textes dans un overlay au-dessus des autres applications.

## Fonctionnalités

- Drops d’images, de vidéos, de sons, de textes, de contenus YouTube (vidéos et clips) et TikTok (vidéos et diaporamas automatiques).
- Envoi global, ciblé vers une personne ou uniquement à soi-même.
- Légendes, envoi anonyme et renvoi d’un drop récent avec `/redrop`, qui conserve la cible d’origine par défaut.
- Files d’attente et arrêt d’un drop en cours.
- Overlay personnalisable : écran, position, taille, volume et affichage de ses propres drops.
- Connexion Discord, utilisateurs connectés, raccourcis globaux et icône Windows.
- Mises à jour directement depuis l’application.

Les commandes Discord sont `/drop`, `/dropme`, `/dropyt`, `/droptt`, `/droptxt`, `/redrop`, `/dropstatus`, `/download` et `/help`.

## Organisation du dépôt

MemeDrop utilise des workspaces npm avec un seul `package-lock.json` :

```text
apps/desktop    Application Vue et Electron pour Windows
apps/server     Backend, bot Discord, OAuth et WebSocket
apps/web        Site Vue et passerelle Nginx
packages/protocol  Types échangés entre le desktop et le serveur
deploy/truenas  Configurations des deux Custom Apps TrueNAS
```

Le fichier `compose.yml` lance le serveur et le site. Seul `memedrop-web` expose le port `3010`; il transmet les routes techniques, dont les téléchargements de mise à jour, au backend.

## Prérequis

- Windows pour utiliser l’application desktop et créer son installateur.
- Node.js 22.13.0 ou plus récent.
- Docker avec Docker Compose pour le serveur et le site.
- Une application Discord avec un bot.

## Configuration

Crée le fichier du serveur :

```sh
cp apps/server/.env.example apps/server/.env
```

| Variable | Description | Obligatoire |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | Token du bot Discord. | Oui |
| `DISCORD_CLIENT_ID` | Identifiant de l’application Discord. | Oui |
| `DISCORD_CLIENT_SECRET` | Secret OAuth2 de l’application Discord. | Oui |
| `DISCORD_GUILD_ID` | Identifiant du serveur Discord. | Oui |
| `MEMEDROP_SERVER_KEY` | Clé partagée avec les applications, avec au moins 16 caractères aléatoires. | Oui |
| `MEMEDROP_IDENTITY_SIGNING_SECRET` | Clé aléatoire privée utilisée pour les sessions Discord. | Oui |
| `PUBLIC_BASE_URL` | Adresse publique de MemeDrop utilisée pour OAuth. | Oui |
| `MEMEDROP_ALLOWED_CHANNEL_IDS` | Salons autorisés, séparés par des virgules. Vide pour tous. | Non |
| `MEMEDROP_ALLOWED_ROLE_IDS` | Rôles autorisés, séparés par des virgules. Vide pour tous. | Non |
| `MEMEDROP_DROP_COOLDOWN_SECONDS` | Délai entre deux drops d’un utilisateur. `0` le désactive. | Non |
| `MEMEDROP_IDENTITY_TOKEN_TTL_SECONDS` | Durée d’une session Discord, 30 jours par défaut. | Non |
| `MEMEDROP_UPDATES_DIR` | Dossier contenant les mises à jour Windows. Compose le configure automatiquement. | Non |

Génère deux valeurs différentes pour les deux secrets MemeDrop :

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Pour le développement local du desktop, crée si besoin un fichier d’environnement dédié :

```sh
cp apps/desktop/.env.example apps/desktop/.env
```

Ce fichier est lu lorsque l’application est lancée depuis le dépôt, mais il n’est pas inclus dans l’installateur Windows. Lors d’une première installation, l’utilisateur renseigne dans l’application l’adresse et la clé fournies par la personne qui héberge MemeDrop. Elles sont ensuite conservées sur l’appareil, y compris après une mise à jour.

## Configurer le bot Discord

1. Crée une application dans le [Discord Developer Portal](https://discord.com/developers/applications).
2. Dans `Bot`, crée le bot et copie son token dans `DISCORD_BOT_TOKEN`.
3. Copie l’Application ID dans `DISCORD_CLIENT_ID` et le secret OAuth2 dans `DISCORD_CLIENT_SECRET`.
4. Active le mode développeur Discord et copie l’identifiant du serveur dans `DISCORD_GUILD_ID`.
5. Dans le générateur OAuth2, sélectionne `bot` et `applications.commands`, puis installe le bot.
6. Ajoute exactement `PUBLIC_BASE_URL` suivi de `/auth/discord/callback` aux Redirect URI OAuth2.

En local, l’URI de redirection est :

```text
http://localhost:3010/auth/discord/callback
```

Aucun intent Discord privilégié ni `Interactions Endpoint URL` n’est nécessaire.

## Lancer en local

Dans `apps/server/.env`, utilise :

```env
PUBLIC_BASE_URL=http://localhost:3010
```

Dans `apps/desktop/.env`, utilise :

```env
MEMEDROP_SERVER_URL=http://localhost:3010
MEMEDROP_SERVER_KEY=la-meme-cle-que-le-serveur
```

Installe toutes les dépendances puis lance le serveur et le site :

```sh
npm install
docker compose up --build
```

Le site est disponible sur `http://localhost:3010`. Lance ensuite le desktop dans un autre terminal :

```sh
npm run dev
```

Pour travailler sur le site avec le rechargement automatique :

```sh
npm run dev:web
```

Le site de développement utilise `http://localhost:5174` et transmet `/health.json` au serveur Docker.

Pour tester `/droptt`, utilise de préférence une instance HTTPS publique. TikTok peut limiter les lectures depuis `localhost`.

## Déployer en production

Configure `PUBLIC_BASE_URL` avec l’origine HTTPS publique exacte et ajoute son callback dans Discord. Expose ensuite le port `3010` du service web derrière un reverse proxy HTTPS ou un tunnel prenant en charge les WebSockets. Cloudflare Tunnel est une option, mais il n’est pas obligatoire.

Le desktop charge le lecteur TikTok sur `/player/tiktok/` à la même adresse que le serveur configuré. Laisse Nginx gérer les en-têtes de cette page : ajouter `X-Frame-Options: DENY` sur tout le domaine bloquerait le lecteur dans l’overlay.

Avec Compose :

```sh
docker compose up -d --build
```

Pour reconstruire uniquement le backend sans interrompre le site :

```sh
docker compose up -d --build --no-deps memedrop-server
```

La page `/health` reste disponible pendant une panne du backend. La sonde `/health.json` renvoie alors un HTTP `503` et les mises à jour sont temporairement indisponibles.

### TrueNAS

Choisis un chemin absolu pour le dépôt sur un dataset accessible aux Apps. Les exemples utilisent `/mnt/POOL/DATASET/memedrop` : remplace `POOL` et `DATASET` par les valeurs de ton installation dans les deux fichiers Compose.

Les deux Custom Apps utilisent ce même dépôt, mais restent arrêtables et redéployables séparément :

- serveur : `deploy/truenas/server.compose.yml`;
- site : `deploy/truenas/web.compose.yml`.

Depuis le dossier du dépôt, crée la configuration du serveur si elle n’existe pas encore :

```sh
cd /mnt/POOL/DATASET/memedrop
cp apps/server/.env.example apps/server/.env
mkdir -p releases/win-signed-v1
```

Renseigne ensuite `apps/server/.env`, puis crée une seule fois le réseau partagé :

```sh
sudo docker network create --driver bridge memedrop-shared
```

Les fichiers de mise à jour sont placés dans `releases/win-signed-v1`. Ce dossier est monté uniquement dans la Custom App serveur.

Le processus Node s’exécute sans privilèges root. Le groupe ajouté avec `group_add` doit disposer au minimum de la lecture sur les releases et du droit de traverser leurs dossiers. Pour utiliser le groupe TrueNAS `apps`, vérifie son GID :

```sh
getent group apps
```

Le troisième champ est son GID, généralement `568`. Renseigne cette valeur dans `group_add` de `deploy/truenas/server.compose.yml`, puis accorde à ce groupe les droits nécessaires depuis l’interface TrueNAS. Tu peux utiliser un autre groupe en renseignant son GID à la place ; aucun accès global à `Everyone` n’est requis.

Crée enfin les deux Custom Apps à partir de leurs fichiers Compose. Le site est publié sur le port `3010` de TrueNAS. Pour un accès public, place ce port derrière le reverse proxy HTTPS ou le tunnel de ton choix et conserve la même origine dans `PUBLIC_BASE_URL`.

Pour mettre à jour le code, exécute `git pull --ff-only` à la racine du dépôt puis reconstruis les images des Custom Apps concernées. De la 4.0.7 à la 4.0.8, reconstruis uniquement `memedrop-server` avant de publier le desktop. Si tu viens d’une version antérieure, reconstruis d’abord `memedrop-web` pour installer le lecteur TikTok.

### Synchronisation TikTok

Avec le serveur et le desktop 4.0.8, les lecteurs se préparent en silence. Le serveur donne le départ dès qu’ils sont prêts, au plus tard après 7 secondes. Les anciennes versions reçoivent le drop à ce moment-là, sans préchargement. Un lecteur qui continue à progresser peut finir sa lecture jusqu’à 12 secondes après la première fin confirmée. Le drop suivant reste collectif.

En cas d’échec, cherche `[tiktok-diag]` dans les logs de `memedrop-server`. Chaque ligne indique le drop, un numéro de lecteur propre à ce drop, le temps depuis le début de la préparation et si l’application réessaie. Aucune option à activer.

- `player-error` : erreur signalée par TikTok. Les [codes du lecteur](https://developers.tiktok.com/docs/en/embed-player) distinguent notamment le contenu introuvable (`1001`), le serveur TikTok (`2001`), la lecture (`3001`) et le démarrage automatique (`3002`). MemeDrop traite `2005` et `429` comme une limitation temporaire.
- `startup-timeout`, `stall-timeout` ou `slide-timeout` : démarrage trop long, lecture figée ou absence de changement de photo. Le délai ne permet pas à lui seul d’identifier la cause.
- `relay-unavailable` ou `iframe-error` : vérifie l’adresse du serveur et l’accès à `/player/tiktok/`.

## Diagnostiquer une commande Discord lente

Ajoute `MEMEDROP_DISCORD_DIAGNOSTICS=true` dans `apps/server/.env` (désactivé par défaut). Après mise à jour du dépôt, reconstruis uniquement le backend (commande ci-dessus ou reconstruction de la Custom App serveur TrueNAS avec son contexte existant). Aucun nouvel installateur desktop ni rebuild du site n’est nécessaire.

Note l’heure du clic sur « Envoyer » et conserve les lignes JSON préfixées `[discord-diag]` des logs serveur, regroupées par `interactionId` :

- `received` : `ageMs` mesure l’âge de l’interaction à sa réception. `attachmentAgeMs` est l’âge de l’identifiant de pièce jointe, **pas** la durée de l’upload ni le temps depuis le clic.
- `phase-start`, `phase-end` et `phase-error` : étapes `ack` (accusé Discord), `execute` (traitement) et `reply` (confirmation), avec leurs durées. `rest-response`, `error` et `completed` complètent le suivi.
- `drop-enqueued` : drop ajouté à la file, **pas** début de lecture sur les appareils. `elapsedMs` situe les événements depuis la réception par le serveur.

Ces diagnostics n’enregistrent ni jetons, ni URL, ni corps ou en-têtes des réponses. Après capture de l’incident, remets la variable à `false` et recrée le conteneur serveur pour désactiver ces logs. Ils servent à localiser l’attente, sans prétendre en corriger la cause.

## Vérifier le projet

Les commandes racine contrôlent tous les workspaces :

```sh
npm run lint
npm run typecheck
npm test
npm run build:protocol
npm run build:app
npm run build:server
npm run build:web
```

## Construire l’application Windows

La version publique se trouve uniquement dans `apps/desktop/package.json`.

```sh
# Installateur local dans release/local/
npm run build

# Release avec auto-update dans release/update/
npm run build:update:win

# Release Authenticode dans release/signed/
npm run build:signed:win
```

Avant la première release avec mise à jour :

```sh
npm run update:keygen
```

La clé privée reste dans `.secrets/` et ne doit jamais être publiée. Le fichier `latest.yml` de la release déployée devient automatiquement la version annoncée par le site, Discord et les applications connectées. La version embarquée lors du build du serveur sert uniquement de secours si ce fichier est absent ou invalide.

Pour publier une mise à jour, publie d’abord la release GitHub correspondante, puis copie l’installateur, le blockmap et les manifestes dans `releases/win-signed-v1`. Remplace `latest.yml` en dernier. Par exemple, une fois les artefacts disponibles sur le serveur :

```sh
SOURCE=/chemin/vers/release/update
TARGET=releases/win-signed-v1
mkdir -p "$TARGET"
cp "$SOURCE"/*.exe "$SOURCE"/*.blockmap "$SOURCE"/update-*.json "$SOURCE"/update-*.json.sig "$TARGET"/
cp "$SOURCE"/latest.yml "$TARGET"/latest.yml.tmp
mv -f "$TARGET"/latest.yml.tmp "$TARGET"/latest.yml
```

Le remplacement final est atomique lorsqu’il reste sur le même dataset. Le serveur détecte ensuite la nouvelle version sans reconstruction ni redémarrage, et le site l’affiche à son prochain rafraîchissement d’état. Ce répertoire de déploiement est ignoré par Git.

Vérifie la version dans `/updates/win-signed-v1/latest.yml` et `/health.json`. L’application installée vérifie les mises à jour au démarrage. Chaque utilisateur lance le téléchargement et l’installation depuis MemeDrop.
