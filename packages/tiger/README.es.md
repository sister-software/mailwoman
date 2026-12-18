<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/tiger

Analice y formatee GEOIDs del Censo de Estados Unidos, valide códigos FIPS de estados y territorios, construya rutas de archivos shapefile TIGER/Line y descargue archivos nacionales de nomenclátor del Censo con tipado completo en TypeScript.

## Instalación

```sh
npm install @mailwoman/tiger
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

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

## Capacidades

- **Análisis y formato de GEOID:** `parseGeoID`, `parseFIPSBlockGeoID`, `parseFIPSTractGeoID`, `formatGeoID` e `isGeoIDComponent` gestionan identificadores de estado, condado, subdivisión de condado, sección censal (tract), grupo de bloques y bloque de tabulación de 15 dígitos con tipos TypeScript con marca nominal.
- **Registros de estados y territorios de Estados Unidos:** Exporta `FIPSStateCode`, `FIPSTerritoryCode`, `AdminLevel1Code`, `StateAbbreviation`, `TerritoryAbbreviation`, `StateName` y predicados de tipo (`isStateFIPSCode`, `isStateAbbreviation`, `isStateLevelAbbreviation`).
- **Tablas de metadatos TIGER:** Incluye códigos tipados de clase de entidad MAF/TIGER (`class-code`), descripciones de áreas legales/estadísticas (`legal-statistical-area`) y códigos de estado funcional (`functional-status`).
- **Manifiestos de archivos TIGER/Line:** Genera rutas de archivo canónicas de la Oficina del Censo y manifiestos de shapefiles por estado mediante `TIGERStateLevelFileName`, `TIGERStateLevelZIPPath`, `TIGERNationZIPPath`, `TIGERStateManifest` y `parseTIGERRelease`.
- **SDK de descarga y nomenclátor (`@mailwoman/tiger/sdk/*`):** Descarga shapefiles TIGER/Line y analiza archivos nacionales de nomenclátor del Censo de Estados Unidos (`place`, `cousubs` y `cbsa`) con concordancias GNIS y GEOID.

## Atribución de datos

Los archivos TIGER/Line Shapefiles y Gazetteer Files de la Oficina del Censo de Estados Unidos (US Census Bureau) son obras del Gobierno de los Estados Unidos y están en el dominio público conforme a 17 U.S.C. § 105.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
