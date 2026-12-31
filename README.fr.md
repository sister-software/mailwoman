<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Analysez, géocodez et rapprochez vos adresses — entièrement hors ligne.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="version npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licence" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="version Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Démo en direct</strong></a> ·
  <a href="https://mailwoman.post/developers">Développeurs</a> ·
  <a href="https://mailwoman.post/start">Démarrage rapide</a> ·
  <a href="https://mailwoman.post/pricing">Tarifs</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Session terminal : npx mailwoman parse transforme une adresse en texte libre en composants JSON structurés" width="760">
</p>

Mailwoman est une plateforme d'intelligence d'adresses hors ligne dédiée à l'analyse
multilingue, au géocodage et au rapprochement d'enregistrements. Elle transforme des
adresses internationales non structurées en champs normalisés (numéro, logement, voie,
localité, région, code postal, pays), résout les coordonnées jusqu'à la toiture ou à
l'entrée d'immeuble lorsque des registres nationaux ou privés les fournissent, et identifie
les doublons au sein de votre propre infrastructure — sans facturation à la requête et sans
API tierce.

Un seul paquet npm embarque le modèle mondial quantifié de ~22 MiB couvrant plus de 215
régions en écritures latines et CJK. Il s'exécute localement dans Node.js, en conteneurs
isolés et dans les navigateurs (via un noyau Rust WebAssembly SIMD de ~122 KiB chargeant le
modèle de ~22 MiB), avec un géocodage planète entière sur couches de données SQLite locales
dans moins de 1 GB de RAM — sans clusters de recherche de 128 GB ni installations libpostal de
plusieurs gigaoctets.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Conçu pour votre équipe

- **Responsables logistique et opérations :** Réduisez les échecs de livraison avant même le
  calcul de tournées. Extrayez les noms d'enseignes, numéros d'appartement et consignes
  chauffeur de lignes d'expédition désordonnées, signalez les boîtes postales et les replis
  de faible précision avant l'expédition, montez vos tables de dépôts privées localement et
  géocodez vos manifestes quotidiens sans frais par arrêt.
- **Dirigeants et responsables sécurité :** Remplacez les factures de géocodage imprévisibles
  à la requête, les clauses de suppression de coordonnées à 30 jours et les sous-traitants
  externes par une licence forfaitaire par entreprise. Conservez définitivement vos
  coordonnées enrichies dans vos propres entrepôts, sans aucun trafic client sortant.
- **Services publics et administrations :** Auditez hors ligne vos registres d'adresses
  municipaux et nationaux, publiez des flux de changements incrémentaux, servez des points de
  terminaison SIG OGC API standards au sein de réseaux isolés et documentez automatiquement
  les licences des jeux de données sans transmettre les dossiers citoyens à des clouds externes.
- **Développeurs travaillant sur des données d'adresses :** Déployez une seule pile légère
  (modèle ~22 MiB et couches de données SQLite locales < 1 GB de RAM) sur Node.js, Cloudflare Workers ou
  navigateurs, rapprochez vos doublons localement ou redirigez vos clients Nominatim, Photon
  et libpostal existants vers des serveurs HTTP locaux prêts à l'emploi.

## Installation

```sh npm2yarn
npm install mailwoman
```

Cette commande installe la CLI, le moteur neuronal et le modèle mondial de ~22 MiB couvrant
les écritures latines et CJK. Pour la résolution de coordonnées, ajoutez
`@mailwoman/resolver-wof-sqlite` et téléchargez les couches de données géographiques locales avec
`mailwoman data pull`.

> [!IMPORTANT]
> Nécessite Node.js `^24.24 || >=26.15.1`.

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

Le [README du paquet `mailwoman`](./packages/mailwoman/README.fr.md) détaille l'utilisation de
la bibliothèque et de la CLI. La page [Première analyse](https://mailwoman.post/start) montre
un appel exécuté de l'analyseur, et la [référence de la bibliothèque](https://mailwoman.post/reference/library)
recense les interfaces publiées.

## Serveurs compatibles clés en main

Si vous exploitez déjà une pile de géocodage, trois serveurs HTTP parlent les formats réseau
utilisés par vos clients actuels. Ils ne nécessitent ni PostgreSQL, ni Elasticsearch, ni
import `osm2pgsql` :

| Paquet                                         | Protocole                                                               | Démarrage                        |
| ---------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`                            | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Autocomplétion Photon — `/api`, `/reverse` (GeoJSON)                    | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (aucun référentiel géographique requis) | `npx @mailwoman/libpostal serve` |

Pointez `Nominatim(domain="localhost:8080")` de geopy sur le premier serveur : le géocodage
direct et inverse continue de fonctionner. L'API renvoie un bloc `annotations` de style
OpenCage contenant le fuseau horaire IANA, le code UN/LOCODE, les codes NUTS de l'UE, les
formats de coordonnées, les horaires solaires et la devise.
[`@mailwoman/annotations`](./packages/annotations) construit ce bloc. Un point de terminaison hébergé
compatible Photon est disponible pour évaluation :

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Les spécifications OpenAPI 3.1 des trois serveurs sont fournies dans chaque paquet et sur
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json).

## Comparaison

Ce tableau compare les prérequis d'exécution de chaque système, sans comparer leur précision.
Mailwoman est issu d'un fork de Pelias Parser et fournit des serveurs compatibles au niveau
protocole pour les trois autres solutions.

|                                    | Mailwoman                                                    | libpostal                | Nominatim                  | Photon                         |
| ---------------------------------- | ------------------------------------------------------------ | ------------------------ | -------------------------- | ------------------------------ |
| Empreinte                          | Modèle ~22 MiB + référentiel géographique SQLite             | Fichier de plusieurs Go  | PostgreSQL + import planet | Index Elasticsearch/OpenSearch |
| Fonctionne dans le navigateur      | Oui (WASM)                                                   | Non                      | Non                        | Non                            |
| Analyse → composants étiquetés     | Oui, avec scores par nœud (calibration isotonique en option) | Oui                      | —                          | —                              |
| Géocodage direct + inverse         | Oui (référentiel Who's On First)                             | Non (analyse uniquement) | Oui                        | Oui                            |
| Autocomplétion / saisie prédictive | Oui (API compatible Photon)                                  | Non                      | Non                        | Oui                            |
| Annotations (fuseau, devise, …)    | Oui, bloc de style OpenCage                                  | Non                      | Non                        | Non                            |

## Fonctionnement

Le traitement se partage en deux volets :

- **Le modèle apprend la grammaire des adresses.** Un transformer byte-stem déterministe de
  22,6 millions de paramètres (~22 MiB int8) exécute une classification de tokens BIO sur un
  schéma postal à 49 étiquettes afin d'identifier rues, logements, localités et codes postaux
  sans hallucinations génératives.
- **Le référentiel géographique fournit la connaissance des lieux.** Une base SQLite Who's On First à
  provenance suivie résout les composants analysés en lieux réels et en coordonnées.

La connaissance du référentiel géographique est injectée au modèle lors de l'inférence sous forme de
_caractéristiques d'entrée souples_ (ancres). Elles éclairent la décision du modèle sans
jamais la remplacer. Si vous connaissez le RAG dans l'univers des LLM, il s'agit ici de RAG
appliqué à la classification de tokens. Chaque composant analysé enregistre un score brut
issu du décodeur neuronal, et une table de calibration isotonique optionnelle
(`createCalibrator`) permet de convertir ces scores bruts en fréquences d'étiquettes observées
pour une version de modèle correspondante. L'analyseur Node.js par défaut n'applique aucune
table de calibration (voir [Ce qu'un score de confiance peut vous
indiquer](https://mailwoman.post/explanation/confidence-and-limits)).

Pour une présentation complète, lisez [Qu'est-ce que Mailwoman](https://mailwoman.post/product).

## Couverture par pays et locale

Le modèle mondial unifié byte-stem traite à la fois les écritures latines et CJK au sein
d'une même tête à 49 étiquettes. Les cibles de support sont déclarées dans
[`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json), où
chaque pays et écriture listé est adossé à des cas de test validés et à des contrôles de version :

| Profondeur de support | Pays (écritures en entrée)                                                            | Preuves                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Point d'adresse**   | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                        | Suite complète de cas pipeline, registres nationaux de points d'adresse et exigences de version hors échantillon (`v25`/`v26`) |
| **Rue**               | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`)        | Cas de test au niveau rue et exigences d'évaluation hors échantillon par pays                                                  |
| **Localité**          | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY (latin), plus US (`ja-Jpan`)   | Cas de test au niveau localité, panels de coordonnées par pays et exigences de version hors échantillon                        |
| **Code postal / CJK** | JP (`ja-Jpan`), plus analyse byte-stem unifiée et panels de coordonnées pour KR et TW | Cas de test JP au niveau code postal et panels de coordonnées de 20 000 lignes pour JP, KR et TW                               |

La [démo navigateur](https://mailwoman.post/demo) sert le même modèle mondial. Les mesures par
pays et les détails de couverture figurent dans la [déclaration de périmètre](./docs/articles/reference/support.mdx) et les
[rapports d'évaluation](./docs/records/evals/).

## Points d'intérêt et requêtes spatiales pour les agents

Toutes les requêtes ne sont pas des adresses. « Restaurants chinois à Londres » est une
recherche de zone, et « quels pays européens comptent le plus de restaurants chinois par
habitant ? » est une agrégation spatiale comparative. Mailwoman résout les recherches
d'établissements individuels sur `poi.db` (une couche spatiale scellée issue d'Overture
Places) et répond aux classements par ville, région et pays via `poi-rollups.db` (construit
à côté de `poi.db` avec `mailwoman gazetteer build poi rollups`). Pour les catégories dépourvues de source sous licence permissive, comme les bornes
d'incendie et les boîtes aux lettres, Mailwoman s'abstient volontairement plutôt que de
renvoyer un résultat vide ayant l'apparence d'une réponse.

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

## Rapprochement d'enregistrements, enrichissement et paquets de l'écosystème

`mailwoman` est le point d'entrée principal de la boîte à outils d'intelligence d'adresses
`@mailwoman/*`. D'autres paquets couvrent le rapprochement d'enregistrements, le formatage,
l'enrichissement géographique et l'outillage pour agents :

| Paquet                                                         | Rôle                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | Rapprochement d'enregistrements piloté par le géocodage : blocage → scoring → regroupement (Fellegi-Sunter)   |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | Résolution d'enregistrements d'adresses hétérogènes en entités géocodées, export GeoJSON                      |
| [`@mailwoman/address-id`](./packages/address-id)               | Clé primaire d'adresse stable (`<state>.<H3-cell>.<hash>`) pour jointures et déduplication                    |
| [`@mailwoman/annotations`](./packages/annotations)             | Le compositeur d'annotations de style OpenCage derrière les serveurs compatibles                              |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | Coordonnée → fuseau horaire IANA (point-in-polygon, `node:sqlite`)                                            |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | Lieu → codes de localisation commerciale UN/LOCODE                                                            |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | Coordonnée UE → régions statistiques NUTS                                                                     |
| [`@mailwoman/codex`](./packages/codex)                         | Formateur d'adresses postales (composants → chaîne par pays) + données de référence associées                 |
| [`@mailwoman/mcp`](./packages/mcp)                             | Serveur MCP exposant l'analyse, le géocodage, la recherche de POI et l'export OverpassQL aux agents sur stdio |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | Lexique de catégories pour la détection de requêtes POI : instantané de taxonomie Overture + synonymes        |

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
Consultez la [Charte de la communauté](https://mailwoman.post/community-guidelines), les
[Directives d'extraction des données](https://mailwoman.post/data-extraction-guidelines), le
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
`@mailwoman/*` qui le composent. Commencez par [`CONTRIBUTING.md`](./CONTRIBUTING.md) pour la carte
d'orientation (workspaces, lectures suivantes, pipeline de publication) et
[`docs/articles/`](./docs/articles/) pour l'historique de conception.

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
