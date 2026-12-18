<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/spatial/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
