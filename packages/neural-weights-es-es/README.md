# @mailwoman/neural-weights-es-es

Spanish (`es-ES`) data-only weights overlay for [Mailwoman](https://mailwoman.post). It unlocks Spain address parsing with Spanish postcode anchors, placetype pairs, and autocomplete data while sharing `model.onnx` and `tokenizer.model` from `@mailwoman/neural-weights-en-us` via `mailwoman.baseWeights`.

## Install

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-es-es
```

## Usage

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "es-ES" })
const { tree } = await parser.parse("Calle de Alcalá 42, 28014 Madrid")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Calle de Alcalá 42, 28014 Madrid" --locale es-ES
```

## What this package includes

- **Spanish postcode anchors:** `postcode-es.bin` for five-digit Spanish postcodes.
- **Spanish placetype-pair index:** `pair-index-es.bin` for dependent-locality disambiguation.
- **Autocomplete and street morphology:** `fst-es-es.bin` and `fst-street-morphology.bin`.
- **Shared evidence lexicons:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, and `street-type-lexicon-v4.json`.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

This weights overlay decodes through the `@mailwoman/neural-weights-en-us` model graph. That graph trained on address rows derived from OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` and `PROVENANCE.json` in this package repeat the base model's required attributions, and https://mailwoman.post/resources/osm/attribution explains Mailwoman's ODbL compliance statement.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
