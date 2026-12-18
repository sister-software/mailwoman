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

# @mailwoman/mtf

Un tokenizer de sous-mots rapide compilé de Rust vers WebAssembly, compatible avec les modèles unigrammes SentencePiece. Il encode le texte en identifiants de jetons, chaînes de pièces et décalages d'octets UTF-8 natifs dans Node.js, les navigateurs et Cloudflare Workers, avec un binaire `.wasm` compact d'environ 80 Ko et sans chaîne d'outils native requise à l'installation.

## Installation

```sh
npm install @mailwoman/mtf
```

## Démarrage rapide

```ts
import { readFile } from "node:fs/promises"

import { MTFRuntime, mtfWASMURL } from "@mailwoman/mtf"

const wasmBytes = new Uint8Array(await readFile(mtfWASMURL()))
const modelBytes = new Uint8Array(await readFile("/path/to/tokenizer.model"))

const runtime = await MTFRuntime.instantiate(wasmBytes)
using model = runtime.loadModel(modelBytes)

const { ids, pieces, begins, ends } = model.encode("10 Downing Street, London SW1A 2AA")
console.log(pieces, model.decode(ids))
```

## Comportement à l'exécution

- **Import sans effet de bord :** Importer `@mailwoman/mtf` n'effectue aucune entrée/sortie ni compilation WebAssembly. Appelez `MTFRuntime.instantiate()` avec des octets (`ArrayBuffer` ou `Uint8Array`) ou un `WebAssembly.Module` précompilé (pour Cloudflare Workers, importez `@mailwoman/mtf/wasm/mtf.wasm`).
- **Encodage et décodage synchrones :** Une fois chargé, `model.encode(text)` et `model.decode(ids)` s'exécutent de manière synchrone et copient les résultats hors de la mémoire WebAssembly afin que les tableaux retournés restent valides d'un appel à l'autre.
- **Décalages d'octets UTF-8 natifs :** `begins` et `ends` indiquent les plages exactes d'octets UTF-8 dans la chaîne d'entrée, correspondant à la segmentation unigramme et à la normalisation `nmt_nfkc` de SentencePiece v0.2.2.
- **Libération explicite :** `MTFModel` implémente `Disposable` ; gérez-le avec `using` ou appelez `model.dispose()` une fois terminé pour libérer la mémoire WebAssembly.

## API

| Export                           | Description                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | Instancie le runtime WebAssembly à partir d'octets ou d'un module compilé        |
| `runtime.loadModel(bytes)`       | Charge un `tokenizer.model` unigramme SentencePiece sérialisé dans un `MTFModel` |
| `model.encode(text)`             | Retourne `{ ids, pieces, begins, ends }`                                         |
| `model.decode(ids)`              | Décode des identifiants de jetons en texte UTF-8                                 |
| `model.vocabSize`                | Retourne le nombre d'entrées du vocabulaire                                      |
| `mtfWASMURL()`                   | Résout l'URL empaquetée `wasm/mtf.wasm` relative au module                       |

## Voir aussi

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — runtime de classificateur neuronal propulsé par `@mailwoman/mtf`
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — compilation WebAssembly de Google SentencePiece en C++
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license). Des parties du cœur Rust portent du code issu de Google SentencePiece (Apache-2.0) et darts-clone (BSD 2-clause). Voir `THIRD_PARTY_NOTICES.md` dans le paquet publié.
