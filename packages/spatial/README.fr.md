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
