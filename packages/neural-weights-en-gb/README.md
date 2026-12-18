# @mailwoman/neural-weights-en-gb

UK English (`en-GB`) data-only weights overlay for [Mailwoman](https://mailwoman.post). It unlocks United Kingdom address parsing with UK postcode anchors, dependent-locality placetype pairs, and autocomplete data while sharing `model.onnx` and `tokenizer.model` from `@mailwoman/neural-weights-en-us` via `mailwoman.baseWeights`.

## Install

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-gb
```

## Usage

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-GB" })
const { tree } = await parser.parse("10 Downing Street, Westminster, London SW1A 2AA")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Downing Street, Westminster, London SW1A 2AA" --locale en-GB
```

## What this package includes

- **UK postcode anchors:** `postcode-gb.bin` and `postcode-prefix-gb-esw.bin` for unit postcodes and outward districts.
- **UK placetype-pair index:** `pair-index-gb.bin`, supplying child-to-parent neighborhood, ward, and borough pairs (for example, `Didsbury` in `Manchester`).
- **Autocomplete and street morphology:** `fst-en-gb.bin` and `fst-street-morphology.bin`.
- **Shared evidence lexicons:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, and `street-type-lexicon-v4.json`.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

This weights overlay decodes through the `@mailwoman/neural-weights-en-us` model graph. That graph trained on address rows derived from OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

The UK placetype-pair index (`pair-index-gb.bin`) includes place-name pairs from Who's On First and London ward names from the Office for National Statistics Postcode Directory:

> Data from Who's On First. License: https://whosonfirst.org/docs/licenses/. Contains Ordnance Survey data © Crown copyright and database right.
>
> Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026. Source: Office for National Statistics licensed under the Open Government Licence v.3.0.

`LICENSE.md` and `PROVENANCE.json` in this package list the full source attributions, and https://mailwoman.post/resources/osm/attribution explains Mailwoman's ODbL compliance statement.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
