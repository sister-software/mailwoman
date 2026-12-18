<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/browser-runtime

Execute o analisador neural de endereços e geocodificador da Mailwoman diretamente no navegador ou em um Web Worker — sem idas e voltas ao servidor, com WebAssembly SIMD e pacotes de país offline verificados por SHA-256.

`@mailwoman/browser-runtime` busca manifestos de versão, faz streaming dos pesos compactados `model.mwn1`, FSTs enxutos e léxicos binários com verificação de integridade, mantendo a inferência fora da thread principal.

## Instalação

```sh
npm install @mailwoman/browser-runtime
```

## Início rápido (analisador em Web Worker)

Mantenha a inferência WASM fora da thread principal com `ParserWorkerClient`. Crie um arquivo de entrada de worker de uma única linha:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

Em seguida, inicialize o worker na sua aplicação, carregue o manifesto de versão padrão e analise endereços localmente:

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

Quer um projeto inicial completo em Vite + TypeScript já conectado a este worker? Execute `npm create mailwoman -- --template checkout-browser`.

## Pacotes de país offline

Armazene previamente em cache o modelo, o kernel WASM, o FST enxuto, os binários de código postal e as camadas SQLite opcionais de um único país na Cache API do navegador com verificação SHA-256:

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

## Principais exportações

| Exportação / subcaminho                           | Finalidade                                                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | Busca e normaliza o manifesto `releases.json` de uma localidade                                 |
| `loadReleaseAssets`                               | Carrega classificador, calibrador, FSTs, índices de pares e gazetteer por intervalos opcional   |
| `buildOfflineCountryPackManifest`                 | Constrói um manifesto determinístico de ativos para um país ISO 3166-1 alfa-2                   |
| `precacheOfflineCountryPack`                      | Baixa, verifica com SHA-256 e armazena em cache um pacote de país em `CacheStorage`             |
| `createOfflineCacheFetch`                         | Envolve um armazenamento pré-cacheado como `fetch`, lançando `NetworkOfflineError` em misses    |
| `@mailwoman/browser-runtime/parser-worker/client` | Wrapper RPC `ParserWorkerClient` com repasse de progresso e `Symbol.dispose`                    |
| `@mailwoman/browser-runtime/parser-worker/worker` | Manipulador de Web Worker autorregistrado para inferência neural e preenchimento automático FST |

## Licença

Sob licença dupla `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
