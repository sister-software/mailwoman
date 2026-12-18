<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/browser-runtime

Führen Sie den neuronalen Adressparser und Geocoder von Mailwoman direkt im Browser oder in einem Web Worker aus — ohne Server-Roundtrips, angetrieben durch WebAssembly SIMD und SHA-256-geprüfte Offline-Länderpakete.

`@mailwoman/browser-runtime` lädt versionierte Release-Manifeste, streamt gepackte `model.mwn1`-Gewichte, kompakte FSTs und binäre Lexika mit Integritätsprüfungen und hält die Inferenz vom Haupt-Thread fern.

## Installation

```sh
npm install @mailwoman/browser-runtime
```

## Schnellstart (Web-Worker-Parser)

Halten Sie die WASM-Inferenz mit `ParserWorkerClient` vom Haupt-Thread fern. Erstellen Sie eine einzeilige Worker-Einstiegsdatei:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

Starten Sie den Worker anschließend aus Ihrer Anwendung, laden Sie das Standard-Release-Manifest und parsen Sie Adressen lokal:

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

Möchten Sie eine vollständige Vite + TypeScript-Startervorlage, die bereits mit diesem Worker verdrahtet ist? Führen Sie `npm create mailwoman -- --template checkout-browser` aus.

## Offline-Länderpakete

Speichern Sie Modell, WASM-Kernel, kompaktes FST, Postleitzahl-Binärdateien und optionale SQLite-Layer eines einzelnen Landes mit SHA-256-Verifizierung vorab in der Browser-Cache-API:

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

## Wichtige Exporte

| Export / Unterpfad                                | Zweck                                                                                         |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | Lädt und normalisiert das `releases.json`-Manifest einer Locale                               |
| `loadReleaseAssets`                               | Lädt Klassifikator, Kalibrator, FSTs, Paar-Indizes und optionalen Range-Gazetteer             |
| `buildOfflineCountryPackManifest`                 | Erstellt ein deterministisches Asset-Manifest für ein ISO-3166-1-Alpha-2-Land                 |
| `precacheOfflineCountryPack`                      | Lädt ein Länderpaket herunter, prüft SHA-256 und speichert es in `CacheStorage`               |
| `createOfflineCacheFetch`                         | Kapselt einen vorab gecachten Speicher als `fetch` und wirft `NetworkOfflineError` bei Miss   |
| `@mailwoman/browser-runtime/parser-worker/client` | `ParserWorkerClient`-RPC-Wrapper mit Fortschrittsmeldungen und `Symbol.dispose`               |
| `@mailwoman/browser-runtime/parser-worker/worker` | Selbstregistrierender Web-Worker-Handler für neuronale Inferenz und FST-Autovervollständigung |

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Quellcode-Weitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
