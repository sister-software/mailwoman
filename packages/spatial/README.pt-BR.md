<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/spatial

Matemática geoespacial, parsing de coordenadas e codecs de grade espacial para TypeScript. Calcule distâncias ortodrômicas, indexe coordenadas com H3, codifique voxels 3D do Japan Ouranos Spatial ID v1.2 e analise strings de coordenadas, Plus Codes e DIGIPINs em um único pacote.

## Instalação

```sh
npm install @mailwoman/spatial
```

## Início rápido

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## Recursos

| Área                         | Exportações                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Distância e geometria**    | `haversine`, `greatCircleDistance`, `GeoPoint`, `GeoBoundingBox`, auxiliares de distância para segmentos e arestas de anéis               |
| **Reconhecimento de pontos** | `pointFromText` e `recognizePointQuery` para decimais, DMS, URIs `geo:`, Plus Codes, H3, geohashes, DIGIPIN e Spatial IDs                 |
| **Indexação H3**             | `GeoPoint.toH3Cell`, `shortenH3Cell`, `expandH3Cell`, `shortCellToPoint` e auxiliares de células de polígonos sobre `@sister.software/h3` |
| **Spatial ID v1.2**          | `parseSpatialID`, `encodeSpatialID`, `decodeSpatialID`, `spatialIDBounds`, `spatialIDParent` e `spatialIDChildren`                        |
| **Codecs de grade**          | Interface `SpatialGridCodec` abrangendo H3, Open Location Code (`decodePlusCode`), DIGIPIN e Spatial ID                                   |
| **Sistemas de coordenadas**  | Conversão OSGB36 (`@mailwoman/spatial/osgb36`), auxiliares Well-Known Text/Binary e utilitários GeoJSON                                   |

## Spatial ID v1.2 e voxels 3D

`@mailwoman/spatial/spatial-id` implementa o padrão japonês IPA Ouranos Spatial ID v1.2 (`z/f/x/y` em Web Mercator padrão e `-z/f/x/y` em Polar Transverse Mercator) em aritmética pura.

- `decodeSpatialID(code)` retorna limites horizontais WGS 84 (`[west, south, east, north]`) e verticais `altitudeBoundsM` (`[minHeight, maxHeight]` em metros acima do geoide), prontos para regiões delimitadoras de 3D Tiles.
- `spatialIDParent` e `spatialIDChildren` percorrem diretamente a hierarquia octree de 8 voxels sem reprojetar coordenadas.

## Relacionados

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — motor gramatical por trás de `recognizePointQuery`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — códigos de país ISO e tabelas postais de referência
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolvedor de árvore de endereços
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Com licença dupla sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
