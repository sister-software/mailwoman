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

# @mailwoman/libpostal

C 툴체인, 네이티브 `libpostal` 빌드, 지명 사전 없이 Mailwoman의 신경망 주소 파서 위에서 libpostal 호환 `/parse` 및 `/expand` HTTP API를 실행하세요.

명령어 하나로 서버를 시작하고 기존 `libpostal` HTTP 클라이언트를 바로 연결할 수 있습니다.

## 빠른 시작

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

또는 Node.js 프로젝트에 설치합니다:

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## 엔드포인트

| 엔드포인트      | libpostal 대응 기능                              |
| --------------- | ------------------------------------------------ |
| `/`             | 엔드포인트 색인과 예제가 포함된 HTML 랜딩 페이지 |
| `/parse`        | `parse_address` — 정렬된 `[{ label, value }]` 쌍 |
| `/expand`       | `expand_address` — 결정론적 정규화 변형          |
| `/openapi.json` | 실시간 OpenAPI 3.1 문서                          |

`/parse`와 `/expand` 모두 `GET` 쿼리 문자열과 `POST` JSON 본문을 지원합니다. `/parse`는 `COMPONENT_TO_LIBPOSTAL`을 통해 Mailwoman의 `ComponentTag` 레이블을 libpostal 레이블(`street` → `road`, `locality` → `city`, `region` → `state`, …)로 매핑합니다.

Mailwoman의 정규화는 결정론적이므로, `/expand`는 libpostal의 확률적 다중 변형 가설 대신 원본 입력과 함께 정규화된 형태 및 약어 확장 형태를 반환합니다.

## 자체 서버에 임베드하기

`createLibpostalApp`은 Node.js, Cloudflare Workers, Deno, Bun에서 바로 사용할 수 있는 표준 웹 `fetch` 기반 Hono 앱을 반환합니다:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

브라우저 클라이언트를 위해 허용적 CORS(`Access-Control-Allow-Origin: *`)가 기본으로 활성화되어 있습니다. 리버스 프록시가 CORS를 처리하는 경우 `--no-cors`(또는 `createLibpostalApp(engine, { cors: false })`)로 비활성화하세요.

## 데이터 출처

libpostal은 좌표 없이 파싱과 확장 결과만 반환하므로 `@mailwoman/libpostal`은 주소 지점 레이어를 읽지 않으며 OpenStreetMap 데이터를 제공하지 않습니다. 출처 및 저작자 표시 필드를 포함하는 지오코딩 인터페이스는 [HTTP 인터페이스 참조](https://mailwoman.post/reference/http)를 확인하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
