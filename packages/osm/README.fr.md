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
