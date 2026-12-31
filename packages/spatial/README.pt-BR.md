<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
