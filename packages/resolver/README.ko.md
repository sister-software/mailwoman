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

# @mailwoman/resolver

파싱된 `AddressTree` 스팬을 실제 장소, 좌표 및 행정 계층으로 해석합니다. `@mailwoman/resolver`는 특정 데이터베이스나 전송 계층에 종속되지 않으면서 후보 순위 지정, 지리적 일관성 검사 및 구체성 정렬을 담당합니다.

## 설치

```sh
npm install @mailwoman/resolver
```

## 빠른 시작

Node의 [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite)나 브라우저의 [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) 같은 임의의 `ResolverBackend`와 `createWOFResolver`를 함께 사용하세요:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFSQLitePlaceLookup({ databasePath: "/path/to/admin.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree`는 일치한 노드에 `lat`, `lon`, 출처 접두사가 붙은 `placeID`(예: `wof:85940195`) 및 리졸버 메타데이터가 포함된 새 `AddressTree`를 반환합니다. 일치하지 않은 스팬은 그대로 유지됩니다.

## 백엔드 독립적 설계

`createWOFResolver`는 `@mailwoman/core/resolver`의 `ResolverBackend`를 구현하는 모든 객체를 받습니다. 로컬 지명 사전을 사용할 수 없을 때는 `@mailwoman/resolver`의 `RemoteResolver`로 HTTP를 통해 트리 해석을 위임할 수 있습니다.

모든 백엔드에서 다음 두 가지 불변식이 유지됩니다:

- **누락된 좌표는 비어 있는 상태로 유지됩니다.** 위치가 없는 지명 사전 레코드(`0, 0`)는 `lat`이나 `lon`을 설정하지 않으므로 `node.lat != null`은 항상 실제 위치를 뜻합니다.
- **해석되지 않은 스팬은 미해석 상태로 유지됩니다.** 리졸버는 중심 좌표를 임의로 만들어 내거나 조회에 실패한 파싱 스팬을 버리지 않습니다.

## 일관성 및 순위 지정

스팬별 독립 해석은 동명 지명 사이에 지리적 불일치를 일으킵니다. 리졸버는 일관된 결과를 유지하기 위해 트리 전체에 걸친 패스를 실행합니다:

| 하위 경로                                        | 역할                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | `createWOFResolver`의 하향식 트리 순회                              |
| `@mailwoman/resolver/admin/winner`               | 최종 장소를 선택하는 `adminLadderForNodes` 및 `resolvedSpecificity` |
| `@mailwoman/resolver/admin/containment`          | 행정 포함 관계에 따라 후보 분할                                     |
| `@mailwoman/resolver/postcode/country-coherence` | 우편번호 형식과 추론된 국가의 일치 여부 검증                        |
| `@mailwoman/resolver/postcode/shape-coherence`   | 국가 구문에 맞지 않는 우편번호 스팬 제외                            |
| `@mailwoman/resolver/span-rescore`               | 해석된 인접 노드를 모호한 스팬의 근거로 활용                        |
| `@mailwoman/resolver/street/evidence`            | 도로 수준 일치를 사용해 지역(locality) 순위 지정                    |
| `@mailwoman/resolver/plausibility`               | 예상 국가 밖으로 해석된 좌표 감지                                   |
| `@mailwoman/resolver/remote-resolver`            | `RemoteResolver` HTTP 클라이언트                                    |

우편번호 구체성은 각 국가의 우편 체계에 맞게 조정됩니다. 단위 수준 우편번호(예: 영국 단위 우편번호, 네덜란드 PC6, 캐나다 도심 LDU)와 세밀한 독일 우편번호는 지역보다 높은 순위를 가지며, 더 넓은 구역 우편번호는 그 아래에 배치됩니다.

## 관련 패키지

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js용 SQLite Who's On First 백엔드
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — WebAssembly와 HTTP 범위 요청 기반 브라우저용 Who's On First 백엔드
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `AddressTree` 및 `ResolverBackend` 타입
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
