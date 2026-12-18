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

# @mailwoman/api-kit

실시간 OpenAPI 3.1/3.0.3 생성, Node.js 호스팅, 일관된 오류 엔벨로프 및 경량 지연 시간 메트릭을 갖춘 웹 표준 Hono API를 구축합니다.

`@mailwoman/api-kit`은 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) 및 [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal) 전반에서 사용하는 공통 HTTP 기반을 제공합니다. 도메인 스키마와 라우트는 이를 소유한 각 패키지에 유지됩니다.

## 설치

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## 빠른 시작

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode`는 유일한 Node 전용 진입점입니다. `OpenAPIHono` 앱은 순수한 `fetch` 핸들러로 유지되므로 수정 없이 Cloudflare Workers, Deno 또는 Bun에 바로 배포할 수 있습니다.

## 포함 기능

- **Node 호스팅 (`serveNode`)** — 웹 표준 `fetch` 앱을 Node HTTP 서버에 바인딩합니다.
- **OpenAPI 생성기 (`attachOpenAPIDocs`, `emitOpenAPIDocuments`)** — 활성 라우트 테이블에서 직접 `/openapi.json`(OpenAPI 3.1)을 제공하거나, 레거시 3.0.3 코드 생성기를 위해 `{ v31, v30 }` 문서를 모두 출력합니다.
- **요청 정규화 및 제한** — 검증 전에 GET 쿼리 파라미터와 JSON POST 본문을 정규화하고 공통 `bodyLimit`(허용 크기를 초과한 페이로드에 대해 `413`)을 적용합니다.
- **일관된 오류 및 메트릭** — `errorResponse`를 통해 `{ error, detail? }` 엔벨로프를 반환하고 `/metrics` 엔드포인트용 계층별 지연 시간 히스토그램을 기록합니다.
- **OSM 추출 방지 가드** — OpenStreetMap 레이어를 연결하는 지오코딩 API를 위한 공통 속도 제한, 저작자 표시 및 열거 방지 도우미입니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
