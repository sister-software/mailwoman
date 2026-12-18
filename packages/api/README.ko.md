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

# @mailwoman/api

하나의 경량 Hono 앱으로 Mailwoman의 통합 HTTP API와 표준 준수 OGC API(Common, Features, Search, DGGS Part 1)를 실시간 OpenAPI 3.1 문서와 함께 제공합니다.

`@mailwoman/api`는 엔진에 종속되지 않으며 웹 표준(`fetch` 기반)으로 구현되어 동일한 앱을 Node.js, Cloudflare Workers 또는 Deno에서 실행할 수 있습니다. Mailwoman의 드롭인 호환 형제 패키지([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon), [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal))와 달리 네이티브 라우트는 엄격한 Zod 검증 스키마와 일관된 JSON 응답 구조를 사용합니다.

## 설치

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## 빠른 시작

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

`MailwomanAPIEngine`의 모든 메서드는 선택 사항입니다. 생략된 메서드는 `501`(`/parse`) 또는 `503`(`/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`)을 반환합니다. `/format`은 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)에서 패키지 내부로 연결되어 있어 엔진 메서드 없이도 동작합니다.

OGC 전용 서버가 필요하면 `@mailwoman/api` 또는 `@mailwoman/api/ogc`에서 `createOGCApp`을 가져오세요.

## 엔드포인트

### 네이티브 Mailwoman 라우트

| 엔드포인트      | 메서드    | 본문 / 쿼리                                    | 엔진 메서드가 없을 때    |
| --------------- | --------- | ---------------------------------------------- | ------------------------ |
| `/parse`        | GET, POST | `{ address, debug? }` 또는 `?address=`         | `501`                    |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                    |
| `/geocode`      | POST      | `{ address }`                                  | `503`                    |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                    |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` 또는 쿼리      | `503`                    |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                    |
| `/reload`       | POST      | —                                              | `503`                    |
| `/format`       | POST      | `{ components, country, options? }`            | 항상 사용 가능           |
| `/health`       | GET       | —                                              | `200` (상태 + 가동 시간) |
| `/metrics`      | GET       | —                                              | 항상 사용 가능           |
| `/openapi.json` | GET       | —                                              | 항상 사용 가능           |

### OGC API 라우트 (Common, Features, Search, DGGS Part 1)

`options.ogc`를 전달하면 자동으로 마운트됩니다.

| 엔드포인트                       | 메서드 | 쿼리 파라미터                      | 비고                           |
| -------------------------------- | ------ | ---------------------------------- | ------------------------------ |
| `/`                              | GET    | `?f=json\|html`                    | OGC 랜딩 페이지                |
| `/conformance`                   | GET    | `?f=json\|html`                    | OGC 적합성 클래스              |
| `/api`                           | GET    | `?f=json`                          | OGC OpenAPI 3.1 문서           |
| `/collections`                   | GET    | `?f=json\|html`                    | 등록된 컬렉션                  |
| `/collections/{id}`              | GET    | `?f=json\|html`                    | 단일 컬렉션 요약               |
| `/collections/{id}/items`        | GET    | `?bbox=&limit=&offset=&f=`         | 선택 활성화 (`ogc.serveItems`) |
| `/search`                        | GET    | `?q=&collections=&bbox=&limit=&f=` | OGC API Search                 |
| `/dggs`                          | GET    | `?f=json\|html`                    | DGGS Part 1 카탈로그           |
| `/dggs/{dggrsId}`                | GET    | `?f=json\|html`                    | DGGRS 메타데이터               |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET    | `?f=json\|html`                    | 구역 요약                      |

모든 오류 응답은 `{ error: string, detail?: string }`을 반환합니다. 요청 검증 실패는 원시 Zod 오류를 노출하지 않고 동일한 응답 형식으로 변환됩니다.

## 옵션

`createMailwomanAPI(engine, options?)`에 두 번째 인자로 전달합니다.

- `cors` — 기본적으로 허용적인 CORS 헤더(`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`)를 전송합니다. CORS를 처리하는 리버스 프록시 뒤에서는 `false`로 설정하세요.
- `bodyLimitBytes` — 버퍼링 전에 요청 본문 크기를 제한합니다(기본값 `2 MiB`, 초과 시 `413`).
- `batchMax` — `POST /batch` 및 `POST /parse/batch`에서 `addresses` 길이를 제한합니다(기본값 `500`, 초과 시 `413`).
- `osmProtection` — 키별 속도 제한과 일일 할당량(`rateLimit`), 순차적 번지 열거 로깅(`enumeration`), 배치 제외(`excludeFromBatch`, 기본값 `true`), 사용자 지정 클라이언트 키 추출(`clientKey`)을 구성합니다.
- `ogc` — `OGCEngine`, 선택적 `baseURL`, 선택적 `dggsLayerReader`, 선택 활성화 옵션 `serveItems`(기본값 `false`)를 사용하여 OGC API Common, Features, Search, DGGS Part 1 라우트를 마운트합니다.

## 좌표 출처 및 OpenStreetMap 보호 장치

모든 `GeocodeResult`는 `coordinate_source`에 출처 레지스트리를 그대로 기록합니다(행정 중심점, 장소, Plus Codes는 `null`).

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

연결된 엔진이 `openstreetmap:` 결과 또는 보강 정보를 반환할 때, `@mailwoman/api`는 비 OSM 계층은 그대로 유지하면서 네 가지 보호 장치를 자동으로 적용합니다.

- **키별 속도 제한 및 할당량:** 각 클라이언트 키를 분당 60건, 일일 1,000건의 OSM 출처 결과로 제한합니다(`Retry-After`와 함께 `429`).
- **배치 제외:** `POST /batch`에서 `excludeOSMSources: true`를 전달하고 보조 OSM 보강 정보를 제거합니다.
- **HTTP 및 JSON 저작자 표시:** `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` 및 결과별 `attribution` 객체를 추가합니다.
- **순차적 열거 로깅:** 제한된 LRU 메모리에서 도로별 고유 번지 수를 추적하고 `osm_enumeration_suspected` 경고를 기록합니다.

## 메트릭

`POST /geocode`와 `POST /batch`는 [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit)을 통해 지연 시간 스냅샷을 기록합니다. `GET /metrics`는 실시간 지연 시간 백분위수와 계층별 카운트를 노출합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
