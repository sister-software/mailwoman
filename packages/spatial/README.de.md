<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
