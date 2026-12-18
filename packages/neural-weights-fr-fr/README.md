<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-fr-fr/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-fr-fr

French (`fr-FR`) data-only weights overlay for [Mailwoman](https://mailwoman.post). It unlocks France address parsing with French postcode anchors, placetype pairs, and autocomplete data while sharing `model.onnx` and `tokenizer.model` from `@mailwoman/neural-weights-en-us` via `mailwoman.baseWeights`.

## Install

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-fr-fr
```

## Usage

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "fr-FR" })
const { tree } = await parser.parse("10 Rue de la Paix, 75002 Paris")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR
```

## What this package includes

- **French postcode anchors:** `postcode-fr.bin` for five-digit French postcodes.
- **French placetype-pair index:** `pair-index-fr.bin` for dependent-locality disambiguation.
- **Autocomplete and street morphology:** `fst-fr-fr.bin` and `fst-street-morphology.bin`.
- **Shared evidence lexicons:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, and `street-type-lexicon-v4.json`.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

This weights overlay decodes through the `@mailwoman/neural-weights-en-us` model graph. That graph trained on address rows derived from OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` and `PROVENANCE.json` in this package repeat the base model's required attributions, and https://mailwoman.post/resources/osm/attribution explains Mailwoman's ODbL compliance statement.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
