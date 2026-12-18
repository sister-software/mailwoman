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
