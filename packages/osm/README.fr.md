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

# @mailwoman/osm

Construisez et interrogez localement des bases de données par pays de points d'adresse OpenStreetMap à l'échelle du bâtiment à partir d'extraits Geofabrik `.osm.pbf`. Ce paquet contient uniquement du code et ne distribue aucun octet de données OpenStreetMap.

## Installation

```sh
npm install mailwoman @mailwoman/osm
```

Nécessite Node.js `^24.22.3 || >=26.13.1`. La construction de bases de données à partir d'extraits `.osm.pbf` nécessite également GDAL (`ogr2ogr`) dans votre `PATH`.

## Démarrage rapide

Construisez et activez une base de données locale par pays via la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

Ouvrez des extraits construits localement par programme avec `OSMRegionDatabaseProvider` :

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## Fonctionnalités

- **Extraction centrée sur les points d'adresse :** Enregistre les coordonnées exactes des nœuds `addr:housenumber` et les centroïdes des polygones de bâtiments, sans jamais synthétiser de plages de numéros à partir de points dispersés.
- **Cache LRU borné de descripteurs :** `OSMRegionDatabaseProvider` met en cache jusqu'à 16 descripteurs de pays ouverts (`maxOpenFiles`) avec un cache de pages SQLite de 8 MiB par fichier (`cacheSizeKiB`) et libère de façon synchrone les descripteurs évincés.
- **Normalisation des voies adaptée aux paramètres régionaux :** Prend en charge la normalisation des noms de rues selon la locale pour `AU`, `CA`, `DE`, `FR`, `GB`, `ID`, `NL`, `NZ`, `PK`, `PL` et `VN` (`streetLocaleForOSMCountry`, `supportedOSMCountries`).
- **Découpage selon les frontières nationales :** Découpe les extraits régionaux Geofabrik aux limites ADM0 afin que les communes frontalières des pays voisins ne s'infiltrent pas dans la base de données d'un pays.
- **Contrôles de politique de licence :** Passez un rappel `admit` à `OSMRegionDatabaseProvider.create` ou définissez `MAILWOMAN_DATA_POLICY=no-share-alike` pour rejeter au démarrage les bases de données soumises au partage à l'identique.

## Frontière ODbL et attribution OpenStreetMap

Les données OpenStreetMap sont publiées sous la licence [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).

- **Paquet npm contenant uniquement du code :** Ce paquet ne renferme aucun extrait, base de données ou jeu d'essai OpenStreetMap. En vertu de la section 2.3(a) de l'ODbL, le logiciel utilisé pour construire ou lire une base de données reste régi par la licence du code de Mailwoman.
- **Bases de données dérivées locales :** Chaque base de données construite est une base de données dérivée OpenStreetMap créée sur votre machine à partir d'un extrait Geofabrik que vous téléchargez. Mailwoman ne publie aucune base de données OpenStreetMap préconstruite, et le répertoire géographique principal de Mailwoman ne contient aucune donnée OpenStreetMap.
- **Obligations d'attribution et de partage à l'identique :** Lorsque vous utilisez publiquement une base de données OpenStreetMap construite ou un service public de géocodage qui s'y appuie, créditez `© OpenStreetMap contributors` avec un lien vers [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) et respectez les sections 4.4 et 4.6 de l'ODbL. Chaque base de données construite enregistre `ODbL-1.0`, son URL source et son empreinte SHA-256 dans `layer_manifest`. Consultez le [guide d'attribution OpenStreetMap](https://mailwoman.post/resources/osm/attribution) pour tous les détails.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
