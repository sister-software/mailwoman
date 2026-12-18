<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/spatial

Geospatial math, coordinate parsing, and spatial grid codecs for TypeScript. Compute great-circle distances, index coordinates with H3, encode Japan Ouranos Spatial ID v1.2 3D voxels, and parse coordinate strings, Plus Codes, and DIGIPINs in one package.

## Install

```sh
npm install @mailwoman/spatial
```

## Quick start

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## Capabilities

| Area                      | Exports                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Distance and geometry** | `haversine`, `greatCircleDistance`, `GeoPoint`, `GeoBoundingBox`, segment and ring-edge distance helpers                      |
| **Point recognition**     | `pointFromText` and `recognizePointQuery` for decimal, DMS, `geo:` URIs, Plus Codes, H3, geohashes, DIGIPIN, and Spatial IDs  |
| **H3 indexing**           | `GeoPoint.toH3Cell`, `shortenH3Cell`, `expandH3Cell`, `shortCellToPoint`, and polygon cell helpers over `@sister.software/h3` |
| **Spatial ID v1.2**       | `parseSpatialID`, `encodeSpatialID`, `decodeSpatialID`, `spatialIDBounds`, `spatialIDParent`, and `spatialIDChildren`         |
| **Grid codecs**           | `SpatialGridCodec` interface spanning H3, Open Location Code (`decodePlusCode`), DIGIPIN, and Spatial ID                      |
| **Coordinate systems**    | OSGB36 conversion (`@mailwoman/spatial/osgb36`), Well-Known Text/Binary helpers, and GeoJSON utilities                        |

## Spatial ID v1.2 and 3D voxels

`@mailwoman/spatial/spatial-id` implements Japan's IPA Ouranos Spatial ID v1.2 (`z/f/x/y` standard Web Mercator and `-z/f/x/y` Polar Transverse Mercator) in pure arithmetic.

- `decodeSpatialID(code)` returns WGS 84 horizontal bounds (`[west, south, east, north]`) and vertical `altitudeBoundsM` (`[minHeight, maxHeight]` in meters above the geoid), ready for 3D Tiles bounding regions.
- `spatialIDParent` and `spatialIDChildren` traverse the 8-voxel octree hierarchy directly without re-projecting coordinates.

## Related

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — grammar engine behind `recognizePointQuery`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — ISO country codes and postal reference tables
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — address tree resolver
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
