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
