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

# @mailwoman/ancestrie

순위 기반 토큰 자동완성 트라이(trie)와 전체 부모-자식 계층 구조를 하나의 간결한 바이너리 파일로 봉인합니다. 단 한 번의 접두사 탐색으로 순위가 매겨진 후보, 별칭, 페이로드, 전체 포함 계보를 Node 또는 브라우저에서 런타임 의존성과 서버 없이 반환합니다.

## 설치

```sh
npm install @mailwoman/ancestrie
```

## 빠른 시작

어디서나 바이너리 아티팩트를 빌드하고 봉인할 수 있습니다. 빌더에는 Node 임포트가 없습니다:

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## 계층 쿼리

봉인 시 `AncestrieBuilder`는 각 항목의 주 부모(`parentIDs[0]`)를 기준으로 전위 및 후위 구간 레이블을 부여하며, 전체 `parentIDs` 목록을 그대로 보존합니다. 포함 여부 검사는 O(1)로 실행되고 하위 항목 스캔은 연속된 범위를 읽습니다:

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## 주요 특징

- **브라우저 및 엣지 지원** — `DataView`를 통해 `fetch(...).then((r) => r.arrayBuffer())`에서 바로 로드할 수 있습니다.
- **도메인 비종속적** — 원하는 토큰, ID, JSON 페이로드, `normalizeToken` 함수를 자유롭게 사용할 수 있습니다.
- **결정적 빌드** — 삽입 순서와 관계없이 `seal()`은 바이트 단위로 동일한 `ANCT` 바이너리를 생성합니다.
- **균형 잡힌 확장** — `autocomplete()`는 완전한 토큰과 부분 입력된 마지막 토큰을 한 번의 패스로 처리하며, 분기별 확장을 제한해 밀집된 서브트리가 더 높은 순위의 형제 노드를 밀어내지 않도록 합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 듀얼 라이선스입니다. 상용 라이선스를 사용하면 AGPL 소스 공개 의무가 면제됩니다. 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
