<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-1d40bc?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/nominatim

PostgreSQL이나 `osm2pgsql` 가져오기 없이 Mailwoman 위에서 Nominatim 호환 정방향 및 역방향 지오코딩 API를 실행하세요.

기존 Nominatim 클라이언트(`geopy`, Leaflet, 직접 작성한 HTTP 코드)의 엔드포인트를 `@mailwoman/nominatim`으로 지정하기만 하면 구조화된 지오코딩과 풍부한 OpenCage 스타일 주석을 바로 이용할 수 있습니다.

## 빠른 시작

전 세계 지명 사전을 한 번 내려받은 뒤 서버를 시작합니다:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

임의의 Nominatim 클라이언트에서 질의합니다:

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

또는 Node.js 프로젝트에 설치합니다:

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## 엔드포인트

| 엔드포인트      | 동작                                                  | 상태   |
| --------------- | ----------------------------------------------------- | ------ |
| `/`             | 엔드포인트 색인과 예제 질의가 포함된 HTML 랜딩 페이지 | 제공됨 |
| `/search`       | 자유 텍스트 `q` 및 구조화 정방향 지오코딩             | 제공됨 |
| `/reverse`      | `lat`/`lon` 기반 점-다각형 포함 판정 역방향 지오코딩  | 제공됨 |
| `/status`       | 상태 확인 및 내장 데이터베이스 빌드 날짜              | 제공됨 |
| `/openapi.json` | 실시간 OpenAPI 3.1 문서                               | 제공됨 |
| `/lookup`       | 알려진 장소 ID 조회                                   | 예정됨 |

`addressdetails=1`은 데이터가 있을 경우 `house_number`와 `road` 수준까지 해석합니다. 입력 중 자동 완성이 필요하신가요? 이 패키지를 [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)과 함께 사용하세요.

## 자체 서버에 임베드하기

`@mailwoman/nominatim`은 엔진에 종속되지 않으며 표준 웹 `fetch` 기반 Hono 앱을 제공합니다:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

브라우저 클라이언트를 위해 허용적 CORS(`Access-Control-Allow-Origin: *`)가 기본으로 활성화되어 있습니다. CORS 헤더를 직접 관리하는 리버스 프록시 뒤에서 실행할 때는 `--no-cors`(또는 `createNominatimApp(engine, { cors: false })`)를 전달하세요.

## 풍부한 주석과 데이터 최신성

- **OpenCage 스타일 `annotations`:** DMS, MGRS, geohash, Maidenhead, Mercator 좌표, 일출·일몰 시각, 키블라 방향, 국기, 국가 전화번호, 통화를 포함하며, 해당 번들이 설치된 경우 IANA 시간대, UN/LOCODE, EU NUTS 코드도 제공합니다.
- **내장 `/status` 출처 정보:** 각 데이터베이스의 봉인된 `layer_manifest`에서 `data_updated`를 보고하고 네이티브 `mailwoman.artifacts` 목록을 함께 제공하므로 정확한 빌드 날짜를 언제든지 확인할 수 있습니다.
- **좌표 출처 및 OSM 저작자 표시:** 주소 지점 결과에는 `mailwoman.coordinate_source`가 포함됩니다. 운영자가 `$MAILWOMAN_DATA_ROOT/db/osm/` 아래에 로컬 OpenStreetMap 레이어를 연결한 경우, 영향을 받는 결과의 `licence`에 ODbL 저작자 표시가 자동으로 추가됩니다. OSM 레이어가 없는 배포에서는 OSM 데이터나 저작자 표시가 절대 출력되지 않습니다. 자세한 내용은 [HTTP 인터페이스 참조](https://mailwoman.post/reference/http)를 확인하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
