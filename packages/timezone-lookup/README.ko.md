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

# @mailwoman/timezone-lookup

서버에서 오프라인으로 임의의 위도와 경도를 해당 IANA 시간대 식별자와 현재 UTC 오프셋으로 해석합니다. `node:sqlite` 위에서 경계 상자(bounding box)로 사전 필터링된 빠른 점-다각형 포함(point-in-polygon) 쿼리를 실행하고, 별도의 tz 데이터베이스 의존성 없이 네이티브 `Intl`로 오프셋을 계산하며, [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations)에 바로 연결할 수 있습니다.

## 설치

```sh
npm install @mailwoman/timezone-lookup
```

## 빠른 시작

[timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder)의 GeoJSON 릴리스로 SQLite 데이터베이스를 빌드한 뒤 CLI 또는 Node에서 조회하세요.

```sh
npx @mailwoman/timezone-lookup build --geojson combined-with-oceans.json --out timezone.db
npx @mailwoman/timezone-lookup --db timezone.db -- 40.7128 -74.0060
# {"timezone":"America/New_York","offsetSec":-18000}
```

```ts
import { TimezoneLookup, makeTimezoneAnnotator, offsetSecForTimezone } from "@mailwoman/timezone-lookup"

using lookup = new TimezoneLookup({ databasePath: "timezone.db" })
const tz = lookup.explore(35.6762, 139.6503) // "Asia/Tokyo"
const offsetSec = tz ? offsetSecForTimezone(tz) : null // 32400

const annotator = makeTimezoneAnnotator(lookup)
```

## 데이터 출처

[timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) 폴리곤(ODbL)을 기반으로 빌드됩니다. 빌드된 시간대 데이터베이스를 재배포할 때는 출처 표시 및 동일 조건 변경 허락(share-alike) 약관이 적용됩니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
