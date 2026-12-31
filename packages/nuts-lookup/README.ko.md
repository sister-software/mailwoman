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

# @mailwoman/nuts-lookup

유럽연합(EU)의 모든 위도와 경도를 오프라인에서 밀리초 단위로 Eurostat NUTS 통계 지역 계층(레벨 1, 2, 3)으로 해석합니다. 로컬 `node:sqlite` 데이터베이스에서 폴리곤 내부 점 판별(point-in-polygon) 쿼리를 실행하며 [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations)에 바로 연결됩니다.

## 설치

```sh
npm install @mailwoman/nuts-lookup
```

## 빠른 시작

[Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco) NUTS GeoJSON 파일에서 SQLite 조회 데이터베이스를 생성한 뒤 CLI 또는 Node에서 조회합니다:

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

NUTS 코드는 접두사로 중첩되므로(`DE3` → `DE30` → `DE300`), `explore()`는 좌표를 포함하는 가장 하위 폴리곤을 찾고 상위 레벨을 자동으로 도출합니다. EU NUTS 범위를 벗어나는 좌표는 `null`을 반환합니다.

## 데이터 출처

Eurostat GISCO NUTS 경계 파일을 기반으로 구축됩니다(행정 경계 저작권 © EuroGeographics). 이 패키지에는 경계 데이터가 포함되어 있지 않습니다. Eurostat에서 다운로드한 GeoJSON 파일로 데이터베이스를 빌드하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
