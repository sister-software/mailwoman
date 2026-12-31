<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/spatial

Matematica geospaziale, parsing delle coordinate e codec di griglie spaziali per TypeScript. Calcola distanze ortodromiche, indicizza le coordinate con H3, codifica voxel 3D Japan Ouranos Spatial ID v1.2 e analizza stringhe di coordinate, Plus Codes e DIGIPIN in un unico pacchetto.

## Installazione

```sh
npm install @mailwoman/spatial
```

## Avvio rapido

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## Funzionalità

| Area                      | Esportazioni                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Distanza e geometria**  | `haversine`, `greatCircleDistance`, `GeoPoint`, `GeoBoundingBox`, helper di distanza per segmenti e bordi di anelli              |
| **Riconoscimento punti**  | `pointFromText` e `recognizePointQuery` per decimali, DMS, URI `geo:`, Plus Codes, H3, geohash, DIGIPIN e Spatial ID             |
| **Indicizzazione H3**     | `GeoPoint.toH3Cell`, `shortenH3Cell`, `expandH3Cell`, `shortCellToPoint` e helper di celle per poligoni su `@sister.software/h3` |
| **Spatial ID v1.2**       | `parseSpatialID`, `encodeSpatialID`, `decodeSpatialID`, `spatialIDBounds`, `spatialIDParent` e `spatialIDChildren`               |
| **Codec di griglia**      | Interfaccia `SpatialGridCodec` per H3, Open Location Code (`decodePlusCode`), DIGIPIN e Spatial ID                               |
| **Sistemi di coordinate** | Conversione OSGB36 (`@mailwoman/spatial/osgb36`), helper Well-Known Text/Binary e utilità GeoJSON                                |

## Spatial ID v1.2 e voxel 3D

`@mailwoman/spatial/spatial-id` implementa lo standard giapponese IPA Ouranos Spatial ID v1.2 (`z/f/x/y` in Web Mercator standard e `-z/f/x/y` in Polar Transverse Mercator) in pura aritmetica.

- `decodeSpatialID(code)` restituisce i limiti orizzontali WGS 84 (`[west, south, east, north]`) e quelli verticali `altitudeBoundsM` (`[minHeight, maxHeight]` in metri sopra il geoide), pronti per le regioni di delimitazione di 3D Tiles.
- `spatialIDParent` e `spatialIDChildren` attraversano direttamente la gerarchia octree a 8 voxel senza riproiettare le coordinate.

## Correlati

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — motore grammaticale alla base di `recognizePointQuery`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — codici paese ISO e tabelle postali di riferimento
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — risolutore di alberi di indirizzi
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente dell'AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
