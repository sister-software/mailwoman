<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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

Nécessite Node.js 24+ (`^24.22.3 || >=26.13.1`).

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

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
