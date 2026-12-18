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

# @mailwoman/nuts-lookup

Résout hors ligne et en quelques millisecondes toute latitude et longitude de l'Union européenne vers sa hiérarchie de régions statistiques Eurostat NUTS (niveaux 1, 2 et 3). Exécute des requêtes point-dans-polygone sur une base de données locale `node:sqlite` et s'intègre directement à [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Installation

```sh
npm install @mailwoman/nuts-lookup
```

## Démarrage rapide

Construisez une base de données SQLite à partir d'un fichier GeoJSON NUTS [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco), puis interrogez-la depuis la CLI ou Node :

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

Comme les codes NUTS s'imbriquent par préfixe (`DE3` → `DE30` → `DE300`), `explore()` localise le polygone englobant le plus précis et déduit automatiquement ses niveaux parents. Les coordonnées situées hors de la couverture NUTS de l'UE renvoient `null`.

## Attribution des données

Construit à partir des fichiers de limites NUTS d'Eurostat GISCO (© EuroGeographics pour les limites administratives). Ce paquet ne distribue aucune donnée de limites. Construisez la base de données à partir du téléchargement GeoJSON d'Eurostat.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
