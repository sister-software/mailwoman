<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-en-us/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-en-us

Base neural address-parser weights for [Mailwoman](https://mailwoman.post). This data-only package ships the shared multi-locale ONNX model, SentencePiece tokenizer, US postcode and placetype-pair artifacts, and evidence lexicons for US English (`en-US`) and Latin-script locales. `@mailwoman/neural` loads it automatically at runtime.

## Install

`mailwoman` installs `@mailwoman/neural-weights-en-us` by default. Install both directly when adding Mailwoman to a project:

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## Usage

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## What this package includes

- **Base model and tokenizer:** `model.onnx` (quantized ONNX sequence labeler) and `tokenizer.model` (SentencePiece unigram vocabulary), shared by all Latin-script locale weights overlays.
- **Inference transitions and calibration:** `crf-transitions.json`, `semi-crf-transitions.json`, `grammar-families.json`, `calibration.json`, and `calibration-per-locale.json`.
- **US retrieval and autocomplete artifacts:** `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin`, `fst-en-us.bin`, and `fst-street-morphology.bin`.
- **Shared evidence lexicons:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, and `street-type-lexicon-v4.json`.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

This model trained on address rows derived from OpenStreetMap alongside public government and open gazetteer sources:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` lists every source whose rows reached the trainer and its required attribution, and `PROVENANCE.json` records the effective training sources with their row counts. The OpenStreetMap training extracts are published separately under ODbL 1.0 at https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract. See https://mailwoman.post/resources/osm/attribution for Mailwoman's ODbL compliance statement.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
