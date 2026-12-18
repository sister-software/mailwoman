<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
