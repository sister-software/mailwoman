<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/recognizer/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/recognizer

A declarative WebAssembly grammar engine that recognizes structured geographic formats inside free text. Detect coordinates, grid codes, place identifiers, highway routes, structural fields, and query intent with compiled automata and typed validated payloads.

Import only the grammar families your application needs so your bundle stays small. Recognition works synchronously on the first call with zero setup, and resolves automatically to static `.wasm` imports on Cloudflare Workers (`workerd`).

## Install

```sh
npm install @mailwoman/recognizer
```

## Quick start

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## Grammar families

Each family lives at its own subpath export with compiled automata and TypeScript payload declarations:

| Subpath                             | Recognizes                                                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | Decimal pairs, DMS pairs, labeled pairs, `geo:` URIs, and map coordinate segments                                            |
| `@mailwoman/recognizer/spatial`     | Open Location Codes (Plus Codes), DIGIPIN, Japan Ouranos Spatial ID v1.2, and GeoJSON objects                                |
| `@mailwoman/recognizer/identifiers` | H3 cell indexes, prefixed geohashes, Who's On First IDs, Census GEOIDs, and GNIS references                                  |
| `@mailwoman/recognizer/route`       | Country-scoped highway and route designators across nine address systems                                                     |
| `@mailwoman/recognizer/structure`   | Character classes, script composition, token classes, segments, and region abbreviations                                     |
| `@mailwoman/recognizer/intent`      | Spatial conjunctions (`coffee near me`), venue qualifiers, route-exit, and feasibility intent (pure TypeScript without WASM) |

## Initialization and tracing

- **Zero-setup default:** Importing `@mailwoman/recognizer` runs no WebAssembly work. The first call to `recognize()` instantiates the embedded engine synchronously.
- **Explicit preload (`init`):** Call `await init()` when you want to preload the binary asynchronously or supply a custom `WebAssembly.Module` in environments that restrict synchronous compilation.
- **Diagnostics and prefix checks:** Pass `{ trace: true }` to `recognize()` to inspect automaton steps and validation rejections, or call `prefixStatus()` to test partial matches.

## Related

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — international postcode grammar family and `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — coordinate math and grid decoders built on these recognitions
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
