<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
