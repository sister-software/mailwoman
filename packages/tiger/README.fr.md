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

# @mailwoman/tiger

Analysez et formatez les GEOID du recensement américain (US Census), validez les codes FIPS des États et territoires, construisez les chemins de fichiers shapefile TIGER/Line et récupérez les fichiers nationaux de répertoire géographique du recensement avec des types TypeScript complets.

## Installation

```sh
npm install @mailwoman/tiger
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { FIPSStateCode, formatGeoID, parseGeoID, StateName, TIGERLevel, TIGERStateLevelZIPPath } from "@mailwoman/tiger"

const parsed = parseGeoID("482012231001050")
console.log(parsed?.state_code, parsed?.county_code, parsed?.tract_code, parsed?.block_code)
// "48" "201" "223100" "1050"

console.log(formatGeoID(parsed!)) // "482012231001050"
console.log(StateName.TX, FIPSStateCode.TX) // "Texas" "48"

const zipPath = TIGERStateLevelZIPPath(FIPSStateCode.TX, TIGERLevel.Tract, 2023)
// "/geo/tiger/TIGER2023/TRACT/tl_2023_48_tract.zip"
```

## Fonctionnalités

- **Analyse et formatage des GEOID :** `parseGeoID`, `parseFIPSBlockGeoID`, `parseFIPSTractGeoID`, `formatGeoID` et `isGeoIDComponent` prennent en charge les identifiants d'État, de comté, de subdivision de comté, de secteur de recensement (tract), de groupe d'îlots et d'îlot de tabulation à 15 chiffres avec des types TypeScript marqués.
- **Registres des États et territoires américains :** Exporte `FIPSStateCode`, `FIPSTerritoryCode`, `AdminLevel1Code`, `StateAbbreviation`, `TerritoryAbbreviation`, `StateName` et des prédicats de type (`isStateFIPSCode`, `isStateAbbreviation`, `isStateLevelAbbreviation`).
- **Tables de métadonnées TIGER :** Inclut les codes typés MAF/TIGER Feature Class Codes (`class-code`), les Legal/Statistical Area Descriptions (`legal-statistical-area`) et les codes de statut fonctionnel (`functional-status`).
- **Manifestes de fichiers TIGER/Line :** Génère les chemins d'archive canoniques du Census Bureau et les manifestes de shapefiles par État via `TIGERStateLevelFileName`, `TIGERStateLevelZIPPath`, `TIGERNationZIPPath`, `TIGERStateManifest` et `parseTIGERRelease`.
- **SDK de téléchargement et de répertoire géographique (`@mailwoman/tiger/sdk/*`) :** Télécharge les shapefiles TIGER/Line et analyse les fichiers nationaux de répertoire géographique du recensement américain (`place`, `cousubs` et `cbsa`) avec les concordances GNIS et GEOID.

## Attribution des données

Les fichiers TIGER/Line Shapefiles et Gazetteer Files du US Census Bureau sont des œuvres du gouvernement des États-Unis et appartiennent au domaine public en vertu de 17 U.S.C. § 105.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
