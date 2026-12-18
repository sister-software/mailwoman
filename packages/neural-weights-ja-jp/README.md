<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-ja-jp/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-ja-jp

Japanese (`ja-JP`) data-only weights overlay for [Mailwoman](https://mailwoman.post). It adds Japanese autocomplete data while sharing the character-level ONNX model (`model.onnx`) and character vocabulary (`char-vocab.json`, with no SentencePiece tokenizer) from `@mailwoman/neural-weights-cjk` via `mailwoman.baseWeights`.

## Install

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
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

- **Japanese autocomplete index:** `fst-ja-jp.bin` for fast Japanese place-name prefix lookup.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

This weights overlay decodes through the `@mailwoman/neural-weights-cjk` character-level model graph. Its Japanese training data credits Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), Who's On First (https://whosonfirst.org/docs/licenses/), and the National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト). See `LICENSE.md`, `PROVENANCE.json`, and `@mailwoman/neural-weights-cjk` for full source attributions.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
