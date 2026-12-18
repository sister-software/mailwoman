<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-active.svg" alt="한국어"></a>
</p>

# @mailwoman/spatial

TypeScript용 지리공간 수학, 좌표 파싱, 공간 그리드 코덱 패키지입니다. 대원 거리 계산, H3 기반 좌표 인덱싱, 일본 Ouranos Spatial ID v1.2 3D 복셀 인코딩, 그리고 좌표 문자열·Plus Codes·DIGIPIN 파싱을 하나의 패키지에서 제공합니다.

## 설치

```sh
npm install @mailwoman/spatial
```

## 빠른 시작

```ts
import { GeoPoint, haversine, pointFromText } from "@mailwoman/spatial"

// Great-circle distance in kilometers (San Francisco to Los Angeles)
const km = haversine(37.7749, -122.4194, 34.0522, -118.2437)

// H3 hexagonal index from a point
const cell = new GeoPoint([-122.4194, 37.7749]).toH3Cell(9)

// Recognize coordinates, Plus Codes, DIGIPINs, H3 cells, or Spatial IDs
const reading = pointFromText("37.7749° N, 122.4194° W")
```

## 주요 기능

| 영역                   | 내보내기                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **거리 및 지오메트리** | `haversine`, `greatCircleDistance`, `GeoPoint`, `GeoBoundingBox`, 선분 및 링 엣지 거리 도우미                             |
| **지점 인식**          | 십진수, DMS, `geo:` URI, Plus Codes, H3, 지오해시, DIGIPIN, Spatial ID용 `pointFromText` 및 `recognizePointQuery`         |
| **H3 인덱싱**          | `@sister.software/h3` 기반의 `GeoPoint.toH3Cell`, `shortenH3Cell`, `expandH3Cell`, `shortCellToPoint` 및 다각형 셀 도우미 |
| **Spatial ID v1.2**    | `parseSpatialID`, `encodeSpatialID`, `decodeSpatialID`, `spatialIDBounds`, `spatialIDParent`, `spatialIDChildren`         |
| **그리드 코덱**        | H3, Open Location Code(`decodePlusCode`), DIGIPIN, Spatial ID를 아우르는 `SpatialGridCodec` 인터페이스                    |
| **좌표계**             | OSGB36 변환(`@mailwoman/spatial/osgb36`), Well-Known Text/Binary 도우미, GeoJSON 유틸리티                                 |

## Spatial ID v1.2 및 3D 복셀

`@mailwoman/spatial/spatial-id`는 일본 IPA Ouranos Spatial ID v1.2(`z/f/x/y` 표준 Web Mercator 및 `-z/f/x/y` Polar Transverse Mercator)를 순수 산술 연산으로 구현합니다.

- `decodeSpatialID(code)`는 WGS 84 수평 경계(`[west, south, east, north]`)와 수직 `altitudeBoundsM`(지오이드 기준 미터 단위 `[minHeight, maxHeight]`)을 반환하여 3D Tiles 경계 영역에 바로 사용할 수 있습니다.
- `spatialIDParent` 및 `spatialIDChildren`은 좌표를 다시 투영하지 않고 8-복셀 옥트리 계층을 직접 탐색합니다.

## 관련 패키지

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — `recognizePointQuery`를 구동하는 문법 엔진
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — ISO 국가 코드 및 우편 참조 테이블
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 주소 트리 리졸버
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스를 사용하면 AGPL 소스 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
