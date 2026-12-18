<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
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

Ejecuta el analizador neuronal de direcciones y geocodificador de Mailwoman directamente en el navegador o en un Web Worker — sin viajes de ida y vuelta al servidor, impulsado por WebAssembly SIMD y paquetes de país sin conexión verificados con SHA-256.

`@mailwoman/browser-runtime` descarga manifiestos de versión, transmite pesos empaquetados `model.mwn1`, FST compactos y léxicos binarios con comprobaciones de integridad, y mantiene la inferencia fuera del hilo principal.

## Instalación

```sh
npm install @mailwoman/browser-runtime
```

## Inicio rápido (analizador en Web Worker)

Mantén la inferencia WASM fuera del hilo principal con `ParserWorkerClient`. Crea un archivo de entrada de worker de una sola línea:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

Luego inicia el worker desde tu aplicación, carga el manifiesto de lanzamiento predeterminado y analiza direcciones localmente:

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

¿Quieres una plantilla inicial completa de Vite + TypeScript conectada con este worker? Ejecuta `npm create mailwoman -- --template checkout-browser`.

## Paquetes de país sin conexión

Almacena previamente en caché el modelo, el núcleo WASM, el FST compacto, los binarios de códigos postales y las capas SQLite opcionales de un solo país en la API Cache del navegador con verificación SHA-256:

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

## Exportaciones principales

| Exportación / subruta                             | Propósito                                                                                     |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | Descarga y normaliza el manifiesto `releases.json` de una configuración regional              |
| `loadReleaseAssets`                               | Carga el clasificador, calibrador, FST, índices de pares y el nomenclátor por rangos opcional |
| `buildOfflineCountryPackManifest`                 | Construye un manifiesto de recursos determinista para un país ISO 3166-1 alfa-2               |
| `precacheOfflineCountryPack`                      | Descarga, verifica con SHA-256 y almacena en caché un paquete de país en `CacheStorage`       |
| `createOfflineCacheFetch`                         | Envuelve una caché precargada como `fetch`, lanzando `NetworkOfflineError` en caso de fallo   |
| `@mailwoman/browser-runtime/parser-worker/client` | Envoltorio RPC `ParserWorkerClient` con reenvío de progreso y `Symbol.dispose`                |
| `@mailwoman/browser-runtime/parser-worker/worker` | Manejador de Web Worker autorregistrado para inferencia neuronal y autocompletado FST         |

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
