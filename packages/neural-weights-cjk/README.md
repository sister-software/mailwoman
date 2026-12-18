<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-cjk/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-cjk

Base character-level neural address-parser weights for [Mailwoman](https://mailwoman.post) covering Japanese, Korean, Traditional Chinese (Taiwan), and Simplified Chinese scripts under one model. This data-only package uses a direct Unicode character vocabulary with no SentencePiece tokenizer and serves as the base weights package for `@mailwoman/neural-weights-ja-jp` and `@mailwoman/neural-weights-zh-cn`.

## Install

The default global `@mailwoman/neural-weights-en-us` byte-stem model already handles CJK scripts natively on the built-in Rust runtime without `onnxruntime-node`. Install this legacy character-level weights package together with the optional `onnxruntime-node` peer dependency only when you explicitly target the standalone CJK character graph:

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
```

## Usage

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## What this package includes

- **Character-level ONNX model:** `model.onnx`, shared across Japanese, Korean, and Chinese parsing without external channel inputs.
- **Character vocabulary:** `char-vocab.json`, mapping Unicode code points directly with no SentencePiece tokenizer.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

Training data for this model incorporates public address and administrative registries:

- **Japan:** Address data © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), administrative names from Who's On First (https://whosonfirst.org/docs/licenses/), and corporate-number data from the National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト).
- **South Korea:** Road-name address data (도로명주소, 주소DB) and local permit data (지방행정인허가데이터) from the Ministry of the Interior and Safety (행정안전부), licensed under Korea Open Government License Type 1 (공공누리 제1유형).
- **Taiwan:** Address data © Overture Maps Foundation contributors from OpenAddresses under the Open Government Data License, Taiwan, v1.0 (政府資料開放授權條款－第1版): New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government, and Kinmen County Civil Affairs Office. Company registry data is from the Ministry of Economic Affairs, Administration for Commerce Development (經濟部商業發展署).

See `LICENSE.md` and `PROVENANCE.json` in this package for full source details.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
