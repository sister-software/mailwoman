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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Un analyseur d'adresses postales calibré et augmenté par recherche.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="version npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licence" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="version Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Démo en direct</strong></a> ·
  <a href="https://mailwoman.post">Documentation & blog</a> ·
  <a href="https://mailwoman.post/start">Démarrage rapide</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Session terminal : npx mailwoman parse transforme une adresse en texte libre en composants JSON structurés" width="760">
</p>

Mailwoman transforme les adresses postales en texte libre en composants structurés
(numéro, voie, localité, région, code postal, pays) et les résout en coordonnées à partir
d'un répertoire géographique ouvert. C'est un petit encodeur Transformer (~30 M de paramètres)
qui effectue une classification de tokens BIO sur un schéma de 33 étiquettes. Ce **n'est pas**
un LLM et aucune de ses briques n'est générative. Il réalise une reconnaissance d'entités
classique, une approche adaptée aux chaînes courtes et structurées.

Il fonctionne dans Node.js et dans le navigateur, sans Elasticsearch ni installation
libpostal de plusieurs gigaoctets. Le modèle pèse environ 30 Mo. Il résout les coordonnées
depuis un répertoire SQLite au niveau de précision le plus fin disponible : unité
administrative, code postal, rue ou bâtiment (registres nationaux américain et français).

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Installation

```sh npm2yarn
npm install mailwoman
```

Cette commande installe la CLI, le moteur d'inférence neuronal et les poids du modèle
anglais américain. Pour les adresses françaises, ajoutez `@mailwoman/neural-weights-fr-fr`.
Pour la résolution de coordonnées, ajoutez `@mailwoman/resolver-wof-sqlite`.

> [!IMPORTANT]
> Nécessite Node.js ≥ 24.18.0.

## CLI

```sh
# Découper une adresse en composants
mailwoman parse "350 5th Ave, New York, NY 10118"

# Autres formats de sortie
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # ou : xml, outline

# Résoudre les composants vers un lieu Who's On First + coordonnée (requiert une base SQLite)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Géocoder (coordonnée administrative ou de code postal)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## Bibliothèque

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

Le [README du paquet `mailwoman`](./packages/mailwoman/README.md) détaille l'utilisation de
la bibliothèque et de la CLI. La page [Premier parsing](https://mailwoman.post/start) montre
un appel exécuté de l'analyseur, et la [référence de la bibliothèque](https://mailwoman.post/reference/library)
recense les interfaces publiées.

## Serveurs compatibles clés en main

Si vous exploitez déjà une pile de géocodage, trois serveurs HTTP parlent les formats réseau
utilisés par vos clients actuels. Ils ne nécessitent ni PostgreSQL, ni Elasticsearch, ni
import `osm2pgsql` :

| Paquet                                         | Protocole                                                 | Démarrage                        |
| ---------------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`              | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Autocomplétion Photon — `/api`, `/reverse` (GeoJSON)      | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (aucun répertoire requis) | `npx @mailwoman/libpostal serve` |

Pointez `Nominatim(domain="localhost:8080")` de geopy sur le premier serveur : le géocodage
direct et inversé continue de fonctionner. L'API renvoie un bloc `annotations` de style
OpenCage contenant le fuseau horaire IANA, le code UN/LOCODE, les codes NUTS de l'UE, les
formats de coordonnées, les horaires solaires et la devise.
[`@mailwoman/annotations`](./annotations) construit ce bloc. Un point de terminaison hébergé
compatible Photon est disponible pour évaluation :

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Les spécifications OpenAPI 3.1 des trois serveurs sont fournies dans chaque paquet et sur
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml).

## Comparaison

Ce tableau compare les prérequis d'exécution de chaque système, sans comparer leur précision.
Mailwoman est issu d'un fork de Pelias Parser et fournit des serveurs compatibles au niveau
protocole pour les trois autres solutions.

|                                    | Mailwoman                         | libpostal                | Nominatim                  | Photon                         |
| ---------------------------------- | --------------------------------- | ------------------------ | -------------------------- | ------------------------------ |
| Empreinte                          | Modèle ~30 Mo + répertoire SQLite | Fichier de plusieurs Go  | PostgreSQL + import planet | Index Elasticsearch/OpenSearch |
| Fonctionne dans le navigateur      | Oui (WebGPU / WASM)               | Non                      | Non                        | Non                            |
| Parsing → composants étiquetés     | Oui, avec confiance calibrée      | Oui                      | —                          | —                              |
| Géocodage direct + inversé         | Oui (répertoire Who's On First)   | Non (parsing uniquement) | Oui                        | Oui                            |
| Autocomplétion / saisie prédictive | Oui (API compatible Photon)       | Non                      | Non                        | Oui                            |
| Annotations (fuseau, devise, …)    | Oui, bloc de style OpenCage       | Non                      | Non                        | Non                            |

## Fonctionnement

Le traitement se partage en deux volets :

- **Le modèle apprend la grammaire.** Un étiqueteur de séquences entraîné de zéro sur un
  corpus varié d'adresses réelles et synthétiques détermine quel segment correspond à une
  rue, une localité ou un code postal.
- **Le répertoire fournit la connaissance des lieux.** Une base Who's On First à provenance
  suivie résout les composants analysés en lieux réels et en coordonnées.

La connaissance du répertoire est injectée au modèle lors de l'inférence sous forme de
_caractéristiques d'entrée souples_ (ancres). Elles éclairent la décision du modèle sans
jamais la remplacer. Si vous connaissez le RAG dans l'univers des LLM, il s'agit ici de RAG
appliqué à la classification de tokens. Les scores de confiance renvoyés par l'analyseur
sont des probabilités calibrées : lorsqu'il indique `0.88`, il a raison environ 88 % du
temps.

Pour une présentation complète, lisez [What Mailwoman Is](https://mailwoman.post/product).

## Couverture par pays et locale

Une locale ne figure ici que lorsqu'une évaluation notée sur coordonnées l'étaye.

| Niveau                                   | Locales                                                | Ce qui étaye le classement                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| **1 — premier rang, seuils bloquants**   | US, FR                                                 | Des seuils d'évaluation par étiquette bloquent chaque version. Panel de coordonnées FR (n=3000) : 100 % résolus, resolved-p90 6.6 km |
| **2 — entraînée + panel de coordonnées** | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | Panels de coordonnées par locale (n=1000 chacun), resolved-p90 ≤ 10 km sur l'ensemble, et NL resolved-p50 0.05 km                    |
| **3 — entraînée, mesure encore légère**  | NO, SE                                                 | Des panels de coordonnées existent, et les modes d'erreur restants sont encore en cours d'analyse.                                   |

La [démo navigateur](https://mailwoman.post/demo) couvre les mêmes locales. Les mesures par
pays sont consignées dans la [déclaration de périmètre](./docs/engineering/SCOPE.mdx) et les
[rapports d'évaluation](./docs/records/evals/).

## Points d'intérêt et requêtes spatiales pour les agents

Toutes les requêtes ne sont pas des adresses. « Restaurants chinois à Londres » est une
recherche de zone, et « quels pays européens comptent le plus de restaurants chinois par
habitant ? » est une agrégation spatiale comparative. Mailwoman résout les recherches
d'établissements individuels sur `poi.db` (une couche spatiale scellée issue d'Overture
Places) et répond aux classements par ville, région et pays via `poi-rollups.db` (construit
à côté de `poi.db` avec `mailwoman gazetteer build poi rollups`). Les catégories dépourvues
de source sous licence permissive, comme les bornes d'incendie et les boîtes aux lettres,
s'abstiennent volontairement plutôt que de renvoyer un résultat vide ayant l'apparence d'une
réponse.

[`@mailwoman/mcp`](./packages/mcp) expose sept outils par défaut en lecture seule sur stdio
pour Codex CLI, Claude Code et d'autres clients MCP : `mailwoman_parse`,
`mailwoman_geocode`, `mailwoman_places_in_bbox`, `mailwoman_poi_search`,
`mailwoman_poi_aggregate`, `mailwoman_overpass_export` et `mailwoman_layer_manifest`.
`mailwoman_poi_aggregate` fournit des comptages observés en borne inférieure sur une base
`source_present`, des dénominateurs canoniques de population Who's On First, la part dans la
catégorie parente (`chinese_restaurant / restaurant`), des métadonnées explicites
d'appartenance transcontinentale et des hypothèses abductives structurées (`fact`,
`deduction`, `estimate`, `hypothesis`) dès qu'une couverture inégale ou la granularité de la
taxonomie risque de biaiser un classement.

```sh
# Rechercher des établissements individuels dans ou près d'un lieu
mailwoman poi "gas station near Springfield, IL" --db poi.db

# Lister les entités administratives intersectant une emprise WGS-84
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Construire la base compagnon scellée poi-rollups.db pour les classements multi-villes et multi-pays
mailwoman gazetteer build poi rollups
```

Consultez le [guide de configuration MCP](https://mailwoman.post/guides/use-mcp), le
[guide de classement et d'agrégation des POI](https://mailwoman.post/guides/aggregate-pois)
et le [guide des lieux dans une emprise](https://mailwoman.post/guides/find-places-in-bbox).

## Au-delà du parsing et du géocodage

`mailwoman` est le point d'entrée principal de la boîte à outils `@mailwoman/*`. D'autres
paquets couvrent :

| Paquet                                                | Rôle                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`@mailwoman/match`](./match)                         | Rapprochement d'enregistrements geocode-first : blocage → scoring → clustering (Fellegi-Sunter)        |
| [`@mailwoman/entity-resolution`](./entity-resolution) | Résolution d'enregistrements d'adresses hétérogènes en entités géocodées, export GeoJSON               |
| [`@mailwoman/address-id`](./address-id)               | Clé primaire d'adresse stable (`<state>.<H3-cell>.<hash>`) pour jointures et déduplication             |
| [`@mailwoman/annotations`](./annotations)             | Le compositeur d'annotations de style OpenCage derrière les serveurs compatibles                       |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | Coordonnée → fuseau horaire IANA (point-in-polygon, `node:sqlite`)                                     |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | Lieu → codes de localisation commerciale UN/LOCODE                                                     |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | Coordonnée UE → régions statistiques NUTS                                                              |
| [`@mailwoman/codex`](./codex)                         | Formateur d'adresses postales (composants → chaîne par pays) + données de référence associées          |
| [`@mailwoman/mcp`](./packages/mcp)                    | Serveur MCP exposant parse/geocode/recherche POI/export OverpassQL aux agents sur stdio                |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | Lexique de catégories pour la détection de requêtes POI : instantané de taxonomie Overture + synonymes |

## Licence

Mailwoman est proposé sous double licence :

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** pour un usage open source.
  Vous pouvez utiliser, modifier et redistribuer le logiciel, mais vous devez partager vos
  modifications et, pour les services réseau, votre code source.
- **Une licence commerciale** pour un usage propriétaire/commercial sans l'obligation de
  partage du code source de l'AGPL. Contactez `hello@sister.software`.

Les notes de version sont publiées sur la [page des releases GitHub](https://github.com/sister-software/mailwoman/releases).
Un miroir officiel européen du code source est hébergé sur [openCode](https://gitlab.opencode.de/sister-software/mailwoman),
et les poids de modèles pré-entraînés sont publiés sur [Hugging Face](https://huggingface.co/sister-software).
Mailwoman est également référencé dans l'[Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
et documenté sur le [Wiki OpenStreetMap](https://wiki.openstreetmap.org/wiki/Mailwoman).

La [politique de confidentialité](https://mailwoman.post/privacy) précise ce que nous
collectons et ce que nous ne collectons pas. Les financeurs et sponsors peuvent consulter
notre fichier lisible par machine [funding.json](https://mailwoman.post/funding.json).
Consultez les [Règles de la communauté](https://mailwoman.post/community-guidelines), les
[Directives d'extraction de données](https://mailwoman.post/data-extraction-guidelines), le
[Retrait pour atteinte au droit d'auteur](https://mailwoman.post/copyright-takedown) et le
[Retrait de données](https://mailwoman.post/data-takedown) pour les procédures de
gouvernance et de retrait. Signalez les failles de sécurité en privé selon
[`SECURITY.md`](./SECURITY.md).

Les portions de Mailwoman dérivées de [Pelias Parser](https://github.com/pelias/parser)
restent sous licence MIT, et Mailwoman embarque des données tierces soumises à leurs propres
conditions. Consultez [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) pour la liste
complète des attributions.

---

## Développement de Mailwoman

> [!NOTE]
> **Cette section concerne le développement _de_ Mailwoman dans ce dépôt.** Si vous
> souhaitez simplement _utiliser_ Mailwoman, les paquets publiés ci-dessus suffisent. Vous
> n'avez besoin ni de cloner le dépôt, ni de compiler quoi que ce soit, ni de poursuivre la
> lecture.

Mailwoman est un monorepo Yarn 4 : un paquet racine (`mailwoman`) et les workspaces scopés
`@mailwoman/*` qui le composent. Commencez par [`AGENTS.md`](./AGENTS.md) pour la carte
d'orientation (workspaces, lectures suivantes, pipeline de publication) et
[`docs/records/plan/`](./docs/records/plan/) pour l'historique de conception.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b sur tous les workspaces
yarn test           # vitest (s'exécute depuis les sources, sans précompilation)
```

### L'ancien moteur de règles

Mailwoman a débuté comme un fork TypeScript de [Pelias Parser](https://github.com/pelias/parser),
un moteur à base de règles : un tokenizer, un ensemble de classifieurs par dictionnaires et
motifs, et un `ExclusiveCartesianSolver` énumérant les solutions cohérentes. À mesure que
l'étiqueteur neuronal de séquences est devenu le chemin d'analyse principal, le moteur de
règles a été retiré et la v7.0.0 l'a supprimé de l'arborescence (`@mailwoman/classifiers` et
l'implémentation `@mailwoman/core/{solver,classification}`). La dernière version autonome
est le paquet figé `@mailwoman/classifiers@6.x`. Les utilisateurs du paquet publié
s'appuient exclusivement sur le pipeline neuronal.

### Contributions

Créez un fork et ouvrez une pull request vers `main` depuis une branche dédiée. Merci
d'inclure des tests unitaires. Le guide de travail sur les modèles (quelles évaluations une
modification doit valider, comment ajouter un sous-ensemble de données d'entraînement) se
trouve dans [`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Remerciements

Ce projet repose sur le travail de la communauté Pelias, OpenStreetMap, Who's On First,
OpenAddresses et plus largement de l'écosystème géo ouvert. Voir
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
