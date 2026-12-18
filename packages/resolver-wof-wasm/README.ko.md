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

# @mailwoman/resolver-wof-wasm

[`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm)으로 구동되는 브라우저용 Who's On First 지명 리졸버입니다. 다중화된 HTTP 바이트 범위 요청을 사용하여 호스팅된 수 기가바이트 규모의 SQLite 데이터베이스를 브라우저에서 직접 조회하거나, 더 작은 데이터베이스를 메모리에서 열 수 있습니다.

## 설치

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## 빠른 시작

`openRangeDatabase`로 HTTP `Range` 요청을 통해 호스팅된 후보 데이터베이스를 열고 `WOFCandidateTableLookup`으로 조회합니다:

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

`openRangeDatabase`의 두 번째 인수는 준비된 SQLite 런타임 파일(`range-worker.js`, `fetch-helper.js`, `@sqlite.org/sqlite-wasm`)이 포함된 동일 출처 디렉터리입니다. 빌드 중 `@mailwoman/resolver-wof-wasm/host-assets`의 `stageSQLiteRuntimeAssets`를 호출하여 해당 파일을 제자리에 복사하세요. 데이터베이스 호스트는 `Range` 요청에 `206 Partial Content` 및 `Content-Range`로 응답해야 합니다.

## 로드 전략

- **바이트 범위 읽기(`openRangeDatabase`):** 준비된 런타임 URL당 하나의 공유 Web Worker를 통해 열린 데이터베이스를 다중화하며, 64 KiB 청크 단위의 64 MiB LRU 청크 캐시로 지원됩니다. 교차 출처 격리(`COOP` 및 `COEP`)가 활성화된 경우 중첩된 fetch 도우미가 `SharedArrayBuffer`를 통해 범위 읽기를 비동기적으로 스트리밍합니다. 마지막 핸들이 닫히면 공유 워커가 종료되고 WebAssembly 힙을 해제합니다.
- **워커 전체 파일 읽기(`openWholeDatabase`):** 단일 요청 오프라인 인덱스를 위해 압축된 데이터베이스(`.gz` 파일 포함)를 공유 워커의 메모리에 불러옵니다.
- **직접 인메모리 FTS5(`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`):** 독립형 정적 배포를 위해 작은 WOF SQLite 파일이나 `Uint8Array`를 `@sqlite.org/sqlite-wasm`에 직접 로드합니다:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## 조회 및 호스팅 클라이언트

| 하위 경로                                       | 역할                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`, `openWholeDatabase`, `rangeWorkerMemory`, `isSQLiteReadFailure` |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` 및 `makeRangePolygonLookup`                                |
| `@mailwoman/resolver-wof-wasm/host-assets`      | Vite 및 정적 호스트용 `stageSQLiteRuntimeAssets` 빌드 도우미                         |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | `@mailwoman/codex` 우편번호 계층에 맞춘 브라우저 핀 선택 캐스케이드                  |
| `@mailwoman/resolver-wof-wasm/remote/*`         | 호스팅된 자동 완성, 지오메트리, POI, 도로 경로용 타입 지정 HTTP 클라이언트           |

## 관련 패키지

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 트리 수준 해석 및 일관성 패스
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js용 SQLite 대응 패키지
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스를 사용하면 AGPL 소스 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요. Who's On First 데이터는 별도로 CC-BY 4.0 라이선스가 적용됩니다.
