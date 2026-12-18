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
