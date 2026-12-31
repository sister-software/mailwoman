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

# @mailwoman/photon

Elasticsearch 없이 Mailwoman 위에서 GeoJSON `FeatureCollection` 응답을 반환하는 Photon 호환 자동 완성 및 역방향 지오코딩 API를 제공합니다.

`leaflet-control-geocoder`나 [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder) 같은 지도 검색 위젯 뒤에 `@mailwoman/photon`을 배치하거나, 구조화된 조회를 위해 [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)과 함께 사용하세요.

## 빠른 시작

전 세계 지명 사전을 한 번 내려받은 뒤 서버를 시작합니다:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

정방향 및 역방향 질의를 바로 테스트해 보세요:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

직접 호스팅하기 전에 미리 사용해 보고 싶으신가요? 호스팅 체험 엔드포인트 [https://photon.mailwoman.post](https://photon.mailwoman.post)에서 테스트해 보세요.

또는 Node.js 프로젝트에 설치합니다:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## 엔드포인트

| 엔드포인트      | 동작                                                               |
| --------------- | ------------------------------------------------------------------ |
| `/`             | 엔드포인트 색인과 예제 질의가 포함된 HTML 랜딩 페이지              |
| `/api`          | GeoJSON `FeatureCollection` 형식의 정방향 및 실시간 자동 완성 검색 |
| `/reverse`      | GeoJSON `FeatureCollection` 형식의 `lat`/`lon` 역방향 조회         |
| `/openapi.json` | 실시간 OpenAPI 3.1 문서                                            |

질의는 Mailwoman의 FST 자동 완성 계층과 파싱 후 해석 파이프라인을 통해 처리됩니다.

## 자체 서버에 임베드하기

`@mailwoman/photon`은 표준 웹 `fetch` 기반 Hono 앱을 제공합니다:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

브라우저 지도 위젯을 위해 허용적 CORS(`Access-Control-Allow-Origin: *`)가 기본으로 활성화되어 있습니다. 리버스 프록시가 CORS 헤더를 관리하는 경우 `--no-cors`(또는 `createPhotonApp(engine, { cors: false })`)로 비활성화하세요.

## 좌표 출처 및 OSM 저작자 표시

주소 지점 또는 도로 보간 레지스터에서 해석된 기본 피처에는 `mailwoman.coordinate_source` 속성이 포함됩니다. 운영자가 `$MAILWOMAN_DATA_ROOT/db/osm/` 아래에 로컬 OpenStreetMap 레이어를 연결한 경우, 영향을 받는 피처에는 지도 저작자 표시 컨트롤을 위한 `mailwoman.attribution`(`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`)도 포함됩니다. OSM 레이어가 없는 배포에서는 OSM 데이터나 저작자 표시가 절대 출력되지 않습니다. 자세한 내용은 [HTTP 인터페이스 참조](https://mailwoman.post/reference/http)를 확인하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
