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
