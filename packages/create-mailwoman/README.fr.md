<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# create-mailwoman

Passez d'un répertoire vide à un projet Mailwoman prêt à l'emploi en une seule commande. Choisissez parmi cinq modèles prêts pour la production couvrant l'analyse WASM dans le navigateur, les API Docker, les proxys de géocodage compatibles, la déduplication CRM et les couches d'adresses privées BYOD.

## Démarrage rapide

Lancez l'assistant interactif :

```sh
npm create mailwoman
```

Ou passez des options pour générer le projet sans invite interactive :

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Nécessite Node.js 24+ (`^24.24 || >=26.15.1`).

## Modèles

| Modèle               | Contenu inclus                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | Analyseur d'adresse en champ unique pour navigateur avec Vite + TypeScript propulsé par [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) |
| `api-docker`         | Pile Docker Compose pour `ghcr.io/sister-software/mailwoman` avec montages de données en lecture seule et script de test de fumée (smoke test)                                   |
| `drop-in-proxy`      | Serveur de compatibilité Nominatim, Photon ou libpostal avec script de comparaison de trafic miroir                                                                              |
| `warehouse-dedupe`   | Analyse par lots d'adresses CRM CSV et JSONL et déduplication Fellegi-Sunter avec `mailwoman` et `@mailwoman/match`                                                              |
| `byod-address-layer` | Générateur privé de couche d'adresses SQLite (`custom-address-points` et `os-addressbase`), serveur OGC API et délégation optionnelle `--with-os` vers Ordnance Survey           |

Les fichiers générés par les modèles utilisent par défaut la licence `UNLICENSED` afin que le squelette généré ne place jamais le code de votre application sous AGPL. Les paquets Mailwoman utilisés à l'exécution conservent leur propre double licence.

## Options CLI

| Option                         | Description                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `-t, --template <name>`        | Nom du modèle de démarrage                                                        |
| `--adapter <name>`             | Adaptateur proxy pour `drop-in-proxy` (`nominatim`, `photon`, `libpostal`, `all`) |
| `--with-os`                    | Inclure l'assistant optionnel Ordnance Survey Data Hub dans `byod-address-layer`  |
| `--pm <manager>`               | Gestionnaire de paquets pour l'installation (`npm`, `yarn`, `pnpm`, `bun`)        |
| `--mailwoman-version <semver>` | Épingler une version précise des paquets Mailwoman                                |
| `-y, --yes`                    | Accepter les valeurs par défaut sans invite interactive                           |
| `--install` / `--no-install`   | Exécuter ou ignorer l'installation des dépendances                                |
| `--force`                      | Écrire dans un répertoire cible non vide                                          |
| `--list`                       | Lister les modèles disponibles et quitter                                         |
| `-v, --version`                | Afficher la version et quitter                                                    |
| `-h, --help`                   | Afficher l'aide et quitter                                                        |

## Étapes suivantes

Après la génération, placez-vous dans votre nouveau projet et lancez la commande de démarrage du modèle :

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## Licence

Sous licence `MIT` (voir [`LICENSE`](./LICENSE)). Les paquets d'exécution Mailwoman installés par les projets générés restent sous double licence `AGPL-3.0-only OR LicenseRef-Commercial` — voir [mailwoman.post/license](https://mailwoman.post/license).
