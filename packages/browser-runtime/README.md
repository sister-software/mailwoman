<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/browser-runtime/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/browser-runtime

Run Mailwoman's neural address parser and geocoder directly inside the browser or a Web Worker — zero server round-trips, powered by WebAssembly SIMD and SHA-256 verified offline country packs.

`@mailwoman/browser-runtime` fetches versioned release manifests, streams packed `model.mwn1` weights, slim FSTs, and binary lexicons with integrity checks, and keeps inference off the main thread.

## Install

```sh
npm install @mailwoman/browser-runtime
```

## Quick start (Web Worker parser)

Keep WASM inference off the main thread with `ParserWorkerClient`. Create a one-line worker entry file:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

Then boot the worker from your app, load the default release manifest, and parse addresses locally:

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

Want a full Vite + TypeScript starter wired with this worker? Run `npm create mailwoman -- --template checkout-browser`.

## Offline country packs

Precache a single country's model, WASM kernel, slim FST, postcode binaries, and optional SQLite layers into the browser Cache API with SHA-256 verification:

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

## Key exports

| Export / subpath                                  | Purpose                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------ |
| `fetchReleasesManifest`                           | Fetches and normalizes a locale's `releases.json` manifest                     |
| `loadReleaseAssets`                               | Loads classifier, calibrator, FSTs, pair indexes, and optional range gazetteer |
| `buildOfflineCountryPackManifest`                 | Builds a deterministic asset manifest for one ISO 3166-1 alpha-2 country       |
| `precacheOfflineCountryPack`                      | Downloads, SHA-256 verifies, and caches a country pack into `CacheStorage`     |
| `createOfflineCacheFetch`                         | Wraps a precached store as `fetch`, throwing `NetworkOfflineError` on misses   |
| `@mailwoman/browser-runtime/parser-worker/client` | `ParserWorkerClient` RPC wrapper with progress forwarding and `Symbol.dispose` |
| `@mailwoman/browser-runtime/parser-worker/worker` | Self-registering Web Worker handler for neural inference and FST autocomplete  |

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
