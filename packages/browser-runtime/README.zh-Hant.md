<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/browser-runtime

直接在瀏覽器或 Web Worker 中執行 Mailwoman 的神經地址解析器與地理編碼器 — 無需伺服器來回請求，由 WebAssembly SIMD 與經 SHA-256 驗證的離線國家套件提供支援。

`@mailwoman/browser-runtime` 負責抓取帶版本號的發行清單，串流載入封裝的 `model.mwn1` 權重、精簡 FST 與二進位詞典並進行完整性檢查，同時將推論維持在主執行緒之外。

## 安裝

```sh
npm install @mailwoman/browser-runtime
```

## 快速開始（Web Worker 解析器）

使用 `ParserWorkerClient` 將 WASM 推論移出主執行緒。建立一個單行的 Worker 進入點檔案：

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

接著從應用程式啟動該 Worker，載入預設發行清單並在本地解析地址：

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

想要一個已整合此 Worker 的完整 Vite + TypeScript 起始範本？執行 `npm create mailwoman -- --template checkout-browser`。

## 離線國家套件

透過 SHA-256 驗證將單一國家的模型、WASM 核心、精簡 FST、郵遞區號二進位檔與可選的 SQLite 圖層預先快取至瀏覽器 Cache API：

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

## 核心匯出

| 匯出 / 子路徑                                     | 用途                                                                   |
| ------------------------------------------------- | ---------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | 抓取並正規化指定語系的 `releases.json` 清單                            |
| `loadReleaseAssets`                               | 載入分類器、校準器、FST、配對索引以及可選的範圍地名庫                  |
| `buildOfflineCountryPackManifest`                 | 為單一 ISO 3166-1 alpha-2 國家建構確定性的資源清單                     |
| `precacheOfflineCountryPack`                      | 下載、進行 SHA-256 驗證並將國家套件快取至 `CacheStorage`               |
| `createOfflineCacheFetch`                         | 將預先快取的儲存空間封裝為 `fetch`，未命中時拋出 `NetworkOfflineError` |
| `@mailwoman/browser-runtime/parser-worker/client` | 支援進度轉發與 `Symbol.dispose` 的 `ParserWorkerClient` RPC 封裝       |
| `@mailwoman/browser-runtime/parser-worker/worker` | 用於神經推論與 FST 自動補全的自註冊 Web Worker 處理器                  |

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼公開義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
