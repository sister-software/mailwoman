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
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
