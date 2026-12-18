<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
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

Matemática geoespacial, análisis de coordenadas y códecs de cuadrículas espaciales para TypeScript. Calcula distancias ortodrómicas, indexa coordenadas con H3, codifica vóxeles 3D de Japan Ouranos Spatial ID v1.2 y analiza cadenas de coordenadas, Plus Codes y DIGIPIN en un solo paquete.

## Instalación

```sh
npm install @mailwoman/spatial
```

## Inicio rápido

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## Capacidades

| Área                         | Exportaciones                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Distancia y geometría**    | `haversine`, `greatCircleDistance`, `GeoPoint`, `GeoBoundingBox`, utilidades de distancia a segmentos y aristas de anillos               |
| **Reconocimiento de puntos** | `pointFromText` y `recognizePointQuery` para decimales, DMS, URI `geo:`, Plus Codes, H3, geohashes, DIGIPIN y Spatial IDs                |
| **Indexación H3**            | `GeoPoint.toH3Cell`, `shortenH3Cell`, `expandH3Cell`, `shortCellToPoint` y utilidades de celdas de polígonos sobre `@sister.software/h3` |
| **Spatial ID v1.2**          | `parseSpatialID`, `encodeSpatialID`, `decodeSpatialID`, `spatialIDBounds`, `spatialIDParent` y `spatialIDChildren`                       |
| **Códecs de cuadrícula**     | Interfaz `SpatialGridCodec` para H3, Open Location Code (`decodePlusCode`), DIGIPIN y Spatial ID                                         |
| **Sistemas de coordenadas**  | Conversión OSGB36 (`@mailwoman/spatial/osgb36`), utilidades Well-Known Text/Binary y herramientas GeoJSON                                |

## Spatial ID v1.2 y vóxeles 3D

`@mailwoman/spatial/spatial-id` implementa el estándar japonés IPA Ouranos Spatial ID v1.2 (`z/f/x/y` en Web Mercator estándar y `-z/f/x/y` en Polar Transverse Mercator) mediante aritmética pura.

- `decodeSpatialID(code)` devuelve los límites horizontales WGS 84 (`[west, south, east, north]`) y los límites verticales `altitudeBoundsM` (`[minHeight, maxHeight]` en metros sobre el geoide), listos para regiones delimitadoras de 3D Tiles.
- `spatialIDParent` y `spatialIDChildren` recorren directamente la jerarquía octree de 8 vóxeles sin reproyectar coordenadas.

## Relacionados

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — motor de gramática detrás de `recognizePointQuery`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — códigos de país ISO y tablas de referencia postal
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolvedor de árboles de direcciones
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
