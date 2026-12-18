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

# @mailwoman/browser-runtime

Mailwoman의 신경망 주소 파서와 지오코더를 브라우저 또는 Web Worker 안에서 직접 실행합니다 — 서버 왕복 없이 WebAssembly SIMD와 SHA-256으로 검증된 오프라인 국가 팩으로 구동됩니다.

`@mailwoman/browser-runtime`은 버전이 지정된 릴리스 매니페스트를 가져오고, 패킹된 `model.mwn1` 가중치, 슬림 FST, 바이너리 사전을 무결성 검사와 함께 스트리밍하며 추론을 메인 스레드 밖에서 유지합니다.

## 설치

```sh
npm install @mailwoman/browser-runtime
```

## 빠른 시작 (Web Worker 파서)

`ParserWorkerClient`로 WASM 추론을 메인 스레드 밖에서 실행합니다. 한 줄짜리 Worker 진입 파일을 만듭니다:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

그런 다음 앱에서 Worker를 시작하고 기본 릴리스 매니페스트를 로드하여 주소를 로컬에서 파싱합니다:

```ts
import { fetchReleasesManifest } from "@mailwoman/browser-runtime"
import { GLOBAL_RELEASE_LOCALE } from "@mailwoman/browser-runtime/classify"
import { ParserWorkerClient } from "@mailwoman/browser-runtime/parser-worker/client"

const worker = new Worker(new URL("./parser.worker.ts", import.meta.url), { type: "module" })
using client = new ParserWorkerClient(worker)

const manifest = await fetchReleasesManifest(GLOBAL_RELEASE_LOCALE)
const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

if (manifest && release) {
	const controller = new AbortController()
	await client.loadRelease(
		release,
		{
			signal: controller.signal,
			setProgress: (message) => console.log(message),
			setStepLabels: () => {},
			setStepIndex: () => {},
			setBackend: () => {},
		},
		{ locale: manifest.locale }
	)

	const result = await client.classify("1600 Amphitheatre Parkway, Mountain View, CA 94043")
	console.log(result.nodes)
}
```

이 Worker가 연결된 전체 Vite + TypeScript 스타터가 필요하신가요? `npm create mailwoman -- --template checkout-browser`를 실행하세요.

## 오프라인 국가 팩

단일 국가의 모델, WASM 커널, 슬림 FST, 우편번호 바이너리 및 선택적 SQLite 레이어를 SHA-256 검증과 함께 브라우저 Cache API에 사전 캐시합니다:

```ts
import {
	buildOfflineCountryPackManifest,
	createOfflineCacheFetch,
	fetchReleasesManifest,
	precacheOfflineCountryPack,
} from "@mailwoman/browser-runtime"

const manifest = await fetchReleasesManifest()
const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

if (release) {
	const pack = buildOfflineCountryPackManifest({ release, country: "GB" })
	const receipt = await precacheOfflineCountryPack(pack, globalThis.caches, globalThis.fetch)
	console.log(`Cached ${receipt.assetCount} verified assets (${receipt.totalBytes} bytes)`)

	// Strict offline fetch wrapper — answers from cache or throws NetworkOfflineError
	const offlineFetch = createOfflineCacheFetch(globalThis.caches, pack.cacheName)
}
```

## 주요 내보내기

| 내보내기 / 하위 경로                              | 용도                                                                               |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | 로캘의 `releases.json` 매니페스트를 가져오고 정규화합니다                          |
| `loadReleaseAssets`                               | 분류기, 캘리브레이터, FST, 쌍 인덱스 및 선택적 범위 지명 사전을 로드합니다         |
| `buildOfflineCountryPackManifest`                 | 하나의 ISO 3166-1 alpha-2 국가에 대한 결정적 에셋 매니페스트를 생성합니다          |
| `precacheOfflineCountryPack`                      | 국가 팩을 다운로드하고 SHA-256 검증 후 `CacheStorage`에 캐시합니다                 |
| `createOfflineCacheFetch`                         | 사전 캐시된 저장소를 `fetch`로 감싸며 미스 시 `NetworkOfflineError`를 발생시킵니다 |
| `@mailwoman/browser-runtime/parser-worker/client` | 진행 상태 전달과 `Symbol.dispose`를 지원하는 `ParserWorkerClient` RPC 래퍼         |
| `@mailwoman/browser-runtime/parser-worker/worker` | 신경망 추론과 FST 자동 완성을 위한 자동 등록 Web Worker 핸들러                     |

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
