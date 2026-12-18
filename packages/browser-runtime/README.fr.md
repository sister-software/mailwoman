<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/browser-runtime

Exécutez l'analyseur d'adresses neuronal et le géocodeur de Mailwoman directement dans le navigateur ou un Web Worker — sans aller-retour serveur, grâce à WebAssembly SIMD et aux packs pays hors ligne vérifiés par SHA-256.

`@mailwoman/browser-runtime` récupère les manifestes de version, diffuse les poids compressés `model.mwn1`, les FST compacts et les lexiques binaires avec vérification d'intégrité, tout en gardant l'inférence hors du thread principal.

## Installation

```sh
npm install @mailwoman/browser-runtime
```

## Démarrage rapide (analyseur dans un Web Worker)

Gardez l'inférence WASM hors du thread principal avec `ParserWorkerClient`. Créez un fichier d'entrée de worker d'une seule ligne :

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

Lancez ensuite le worker depuis votre application, chargez le manifeste de version par défaut et analysez les adresses localement :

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

Vous souhaitez un projet de démarrage complet Vite + TypeScript déjà câblé avec ce worker ? Exécutez `npm create mailwoman -- --template checkout-browser`.

## Packs pays hors ligne

Mettez en cache à l'avance le modèle, le noyau WASM, le FST compact, les binaires de codes postaux et les couches SQLite optionnelles d'un pays dans l'API Cache du navigateur avec vérification SHA-256 :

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

## Exports principaux

| Export / sous-chemin                              | Rôle                                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | Récupère et normalise le manifeste `releases.json` d'une locale                                |
| `loadReleaseAssets`                               | Charge le classifieur, le calibrateur, les FST, les index de paires et le référentiel en plage |
| `buildOfflineCountryPackManifest`                 | Construit un manifeste déterministe de ressources pour un pays ISO 3166-1 alpha-2              |
| `precacheOfflineCountryPack`                      | Télécharge, vérifie par SHA-256 et met en cache un pack pays dans `CacheStorage`               |
| `createOfflineCacheFetch`                         | Encapsule un cache préchargé comme `fetch`, levant `NetworkOfflineError` en cas d'absence      |
| `@mailwoman/browser-runtime/parser-worker/client` | Wrapper RPC `ParserWorkerClient` avec suivi de progression et `Symbol.dispose`                 |
| `@mailwoman/browser-runtime/parser-worker/worker` | Gestionnaire Web Worker auto-enregistré pour l'inférence neuronale et l'autocomplétion FST     |

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
