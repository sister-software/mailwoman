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
