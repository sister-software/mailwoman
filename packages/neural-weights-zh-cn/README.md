<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/neural-weights-zh-cn/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-zh-cn

Simplified Chinese (`zh-CN`) data-only weights overlay for [Mailwoman](https://mailwoman.post). It adds Chinese autocomplete data while sharing the character-level ONNX model (`model.onnx`) and character vocabulary (`char-vocab.json`, with no SentencePiece tokenizer) from `@mailwoman/neural-weights-cjk` via `mailwoman.baseWeights`.

## Install

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-zh-cn
```

## Usage

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "zh-CN" })
const { tree } = await parser.parse("北京市朝阳区建国门外大街1号")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "北京市朝阳区建国门外大街1号" --locale zh-CN
```

## What this package includes

- **Chinese autocomplete index:** `fst-zh-cn.bin` for fast Chinese place-name prefix lookup.
- **Metadata and provenance:** `model-card.json`, `PROVENANCE.json`, and `LICENSE.md`.

## Attribution

This weights overlay decodes through the `@mailwoman/neural-weights-cjk` character-level model graph. See `LICENSE.md`, `PROVENANCE.json`, and `@mailwoman/neural-weights-cjk` for full source attributions.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
