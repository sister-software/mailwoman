<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/spatial

Geodätische Mathematik, Koordinaten-Parsing und räumliche Gitter-Codecs für TypeScript. Berechnen Sie Großkreisentfernungen, indizieren Sie Koordinaten mit H3, kodieren Sie 3D-Voxel nach Japan Ouranos Spatial ID v1.2 und parsen Sie Koordinatenzeichenketten, Plus Codes und DIGIPINs in einem einzigen Paket.

## Installation

```sh
npm install @mailwoman/spatial
```

## Schnellstart

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## Funktionsumfang

| Bereich                   | Exporte                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Distanz und Geometrie** | `haversine`, `greatCircleDistance`, `GeoPoint`, `GeoBoundingBox`, Hilfsfunktionen für Segment- und Ringkantenabstände                    |
| **Punkterkennung**        | `pointFromText` und `recognizePointQuery` für Dezimalgrad, DMS, `geo:`-URIs, Plus Codes, H3, Geohashes, DIGIPIN und Spatial IDs          |
| **H3-Indizierung**        | `GeoPoint.toH3Cell`, `shortenH3Cell`, `expandH3Cell`, `shortCellToPoint` sowie Polygon-Zellen-Helfer auf Basis von `@sister.software/h3` |
| **Spatial ID v1.2**       | `parseSpatialID`, `encodeSpatialID`, `decodeSpatialID`, `spatialIDBounds`, `spatialIDParent` und `spatialIDChildren`                     |
| **Gitter-Codecs**         | `SpatialGridCodec`-Schnittstelle für H3, Open Location Code (`decodePlusCode`), DIGIPIN und Spatial ID                                   |
| **Koordinatensysteme**    | OSGB36-Umrechnung (`@mailwoman/spatial/osgb36`), Well-Known-Text/Binary-Helfer und GeoJSON-Werkzeuge                                     |

## Spatial ID v1.2 und 3D-Voxel

`@mailwoman/spatial/spatial-id` implementiert Japans IPA Ouranos Spatial ID v1.2 (`z/f/x/y` Standard-Web-Mercator und `-z/f/x/y` Polar Transverse Mercator) in reiner Arithmetik.

- `decodeSpatialID(code)` liefert horizontale WGS-84-Grenzen (`[west, south, east, north]`) und vertikale `altitudeBoundsM` (`[minHeight, maxHeight]` in Metern über dem Geoid), direkt geeignet für 3D-Tiles-Begrenzungsregionen.
- `spatialIDParent` und `spatialIDChildren` durchlaufen die 8-Voxel-Octree-Hierarchie direkt ohne erneute Koordinatenprojektion.

## Verwandte Pakete

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — Grammatik-Engine hinter `recognizePointQuery`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — ISO-Ländercodes und postalische Referenztabellen
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — Adressbaum-Resolver
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
