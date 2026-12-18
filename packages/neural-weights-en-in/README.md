# @mailwoman/neural-weights-en-in

Indian English (`en-IN`) data-only weights overlay for [Mailwoman](https://mailwoman.post). It unlocks Indian address parsing with area-to-city placetype pairs (including historical and renamed English city forms such as `Bangalore` and `Bengaluru`) while sharing `model.onnx` and `tokenizer.model` from `@mailwoman/neural-weights-en-us` via `mailwoman.baseWeights`.

## Install

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-in
```

## Usage

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-IN" })
const { tree } = await parser.parse("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038" --locale en-IN
```

## What this package includes

- **Indian placetype-pair index:** `pair-index-in.bin`, indexing live Who's On First area-to-city pairs and English city rename variants so sub-localities resolve separately from their parent city.
- **Street morphology:** `fst-street-morphology.bin` for street-type analysis.
- **Shared evidence lexicons:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, and `street-type-lexicon-v4.json`.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

This weights overlay decodes through the `@mailwoman/neural-weights-en-us` model graph. That graph trained on address rows derived from OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

The Indian placetype-pair index (`pair-index-in.bin`) uses place data from Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` and `PROVENANCE.json` in this package list the full source attributions, and https://mailwoman.post/resources/osm/attribution explains Mailwoman's ODbL compliance statement.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
