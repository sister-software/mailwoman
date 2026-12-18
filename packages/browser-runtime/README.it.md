<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/browser-runtime

Esegui il parser neurale di indirizzi e il geocodificatore di Mailwoman direttamente nel browser o in un Web Worker — senza round-trip verso il server, alimentato da WebAssembly SIMD e pacchetti paese offline verificati con SHA-256.

`@mailwoman/browser-runtime` scarica manifest di rilascio versionati, trasmette in streaming i pesi compatti `model.mwn1`, gli FST snelli e i lessici binari con controlli di integrità, mantenendo l'inferenza fuori dal thread principale.

## Installazione

```sh
npm install @mailwoman/browser-runtime
```

## Avvio rapido (parser in Web Worker)

Mantieni l'inferenza WASM fuori dal thread principale con `ParserWorkerClient`. Crea un file di ingresso del worker di una sola riga:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

Avvia quindi il worker dalla tua applicazione, carica il manifest di rilascio predefinito e analizza gli indirizzi localmente:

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

Vuoi un progetto iniziale completo Vite + TypeScript già collegato a questo worker? Esegui `npm create mailwoman -- --template checkout-browser`.

## Pacchetti paese offline

Precarica nella Cache API del browser modello, kernel WASM, FST snello, file binari dei codici postali e layer SQLite opzionali di un singolo paese con verifica SHA-256:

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

## Esportazioni principali

| Esportazione / sottopercorso                      | Scopo                                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | Recupera e normalizza il manifest `releases.json` di una locale                         |
| `loadReleaseAssets`                               | Carica classificatore, calibratore, FST, indici di coppie e gazetteer a intervalli      |
| `buildOfflineCountryPackManifest`                 | Costruisce un manifest deterministico delle risorse per un paese ISO 3166-1 alpha-2     |
| `precacheOfflineCountryPack`                      | Scarica, verifica con SHA-256 e salva in cache un pacchetto paese in `CacheStorage`     |
| `createOfflineCacheFetch`                         | Espone uno store precaricato come `fetch`, lanciando `NetworkOfflineError` sui miss     |
| `@mailwoman/browser-runtime/parser-worker/client` | Wrapper RPC `ParserWorkerClient` con inoltro dell'avanzamento e `Symbol.dispose`        |
| `@mailwoman/browser-runtime/parser-worker/worker` | Handler Web Worker autoregistrante per inferenza neurale e completamento automatico FST |

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
