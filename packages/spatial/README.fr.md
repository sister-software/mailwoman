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

# @mailwoman/spatial

Mathématiques géospatiales, analyse de coordonnées et codecs de grilles spatiales pour TypeScript. Calculez des distances orthodromiques, indexez des coordonnées avec H3, encodez des voxels 3D Japan Ouranos Spatial ID v1.2 et analysez des chaînes de coordonnées, Plus Codes et DIGIPIN dans un seul paquet.

## Installation

```sh
npm install @mailwoman/spatial
```

## Démarrage rapide

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## Fonctionnalités

| Domaine                      | Exports                                                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Distance et géométrie**    | `haversine`, `greatCircleDistance`, `GeoPoint`, `GeoBoundingBox`, assistants de distance aux segments et arêtes d'anneaux                 |
| **Reconnaissance de points** | `pointFromText` et `recognizePointQuery` pour décimal, DMS, URI `geo:`, Plus Codes, H3, geohashes, DIGIPIN et Spatial IDs                 |
| **Indexation H3**            | `GeoPoint.toH3Cell`, `shortenH3Cell`, `expandH3Cell`, `shortCellToPoint` et assistants de cellules de polygones sur `@sister.software/h3` |
| **Spatial ID v1.2**          | `parseSpatialID`, `encodeSpatialID`, `decodeSpatialID`, `spatialIDBounds`, `spatialIDParent` et `spatialIDChildren`                       |
| **Codecs de grille**         | Interface `SpatialGridCodec` couvrant H3, Open Location Code (`decodePlusCode`), DIGIPIN et Spatial ID                                    |
| **Systèmes de coordonnées**  | Conversion OSGB36 (`@mailwoman/spatial/osgb36`), assistants Well-Known Text/Binary et utilitaires GeoJSON                                 |

## Spatial ID v1.2 et voxels 3D

`@mailwoman/spatial/spatial-id` implémente le standard japonais IPA Ouranos Spatial ID v1.2 (`z/f/x/y` en Web Mercator standard et `-z/f/x/y` en Polar Transverse Mercator) en arithmétique pure.

- `decodeSpatialID(code)` renvoie les bornes horizontales WGS 84 (`[west, south, east, north]`) et les bornes verticales `altitudeBoundsM` (`[minHeight, maxHeight]` en mètres au-dessus du géoïde), prêtes pour les régions englobantes 3D Tiles.
- `spatialIDParent` et `spatialIDChildren` parcourent directement la hiérarchie octree à 8 voxels sans reprojeter les coordonnées.

## Voir aussi

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — moteur grammatical sous-jacent à `recognizePointQuery`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — codes pays ISO et tables postales de référence
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — résolveur d'arbre d'adresses
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
