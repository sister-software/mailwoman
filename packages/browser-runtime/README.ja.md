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
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/browser-runtime

Mailwoman のニューラル住所パーサーとジオコーダーをブラウザまたは Web Worker 内で直接実行します — サーバー往復ゼロ、WebAssembly SIMD と SHA-256 検証済みのオフライン国別パックによって動作します。

`@mailwoman/browser-runtime` はバージョン管理されたリリースマニフェストを取得し、パックされた `model.mwn1` 重み、スリム FST、バイナリ辞書を整合性チェック付きでストリーミング読み込みしながら、推論をメインスレッドから分離します。

## インストール

```sh
npm install @mailwoman/browser-runtime
```

## クイックスタート（Web Worker パーサー）

`ParserWorkerClient` を使って WASM 推論をメインスレッドから分離します。1 行の Worker エントリファイルを作成します:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

続いてアプリから Worker を起動し、デフォルトのリリースマニフェストを読み込んで、ローカルで住所を解析します:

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

この Worker を組み込んだ完全な Vite + TypeScript スターターが必要ですか？ `npm create mailwoman -- --template checkout-browser` を実行してください。

## オフライン国別パック

単一の国のモデル、WASM カーネル、スリム FST、郵便番号バイナリ、オプションの SQLite レイヤーを SHA-256 検証付きでブラウザの Cache API に事前キャッシュします:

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

## 主なエクスポート

| エクスポート / サブパス                           | 用途                                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | ロケールの `releases.json` マニフェストを取得して正規化します                                  |
| `loadReleaseAssets`                               | 分類器、キャリブレーター、FST、ペアインデックス、任意の範囲ガゼティアを読み込みます            |
| `buildOfflineCountryPackManifest`                 | ISO 3166-1 alpha-2 の 1 カ国向けに決定的なアセットマニフェストを構築します                     |
| `precacheOfflineCountryPack`                      | 国別パックをダウンロードし、SHA-256 検証のうえ `CacheStorage` にキャッシュします               |
| `createOfflineCacheFetch`                         | 事前キャッシュ済みストアを `fetch` としてラップし、ミス時に `NetworkOfflineError` を送出します |
| `@mailwoman/browser-runtime/parser-worker/client` | 進捗通知と `Symbol.dispose` を備えた `ParserWorkerClient` RPC ラッパー                         |
| `@mailwoman/browser-runtime/parser-worker/worker` | ニューラル推論と FST オートコンプリート向けの自己登録型 Web Worker ハンドラー                  |

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
