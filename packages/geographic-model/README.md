<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/geographic-model/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/geographic-model

Model stable geographic concepts, activity affordances, and external vocabulary mappings with verifiable provenance — compiled into deterministic, O(1) lookup artifacts that never smuggle ranking weights into your semantics.

## Install

```sh
npm install @mailwoman/geographic-model
```

## Quick start

Load the packaged compiled model and query concepts, ancestors, and external mappings directly:

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## Schema and compiler

Validate and compile your own geographic model documents with zero query-time graph traversal:

- `validateGeographicModelDocument(input)` and `parseGeographicModelDocument(input)` check structure, cross-table references, `isA` cycles, and inverse reciprocity, reporting every issue with JSONPath locations.
- `compileGeographicModel(input)` materializes transitive `isA` inheritance closures and records every input that produced each derived fact.
- `serializeCompiledModel(model)` emits canonical, byte-identical JSON with keys sorted in code-point order.
- `loadGeographicModelDirectory(root)` from `@mailwoman/geographic-model/load` merges a directory of JSON source files into one validated document.

Authored concepts, source observations, and derived facts use separate branded identifier types and exclude numeric scoring fields, keeping world knowledge separate from learned ranking models.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
