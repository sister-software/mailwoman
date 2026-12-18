<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-ja-jp

適用於 [Mailwoman](https://mailwoman.post) 的日語（`ja-JP`）純資料權重疊加套件。它新增日語自動補全資料，同時透過 `mailwoman.baseWeights` 共用 `@mailwoman/neural-weights-cjk` 中的字元級 ONNX 模型（`model.onnx`）與字元詞彙表（`char-vocab.json`，不使用 SentencePiece 分詞器）。

## 安裝

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
```

## 使用方式

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## 本套件包含的內容

- **日語自動補全索引：** `fst-ja-jp.bin`，用於快速查詢日本地名前綴。
- **中繼資料與來源資訊：** `model-card.json`、`PROVENANCE.json` 與 `LICENSE.md`。

## 署名資訊

本權重疊加套件透過 `@mailwoman/neural-weights-cjk` 字元級模型圖進行解碼。其日語訓練資料致謝 Overture Maps Foundation 貢獻者 (https://docs.overturemaps.org/attribution/)、Who's On First (https://whosonfirst.org/docs/licenses/) 以及日本國稅廳法人編號公布網站（国税庁 法人番号公表サイト）。完整的資料來源署名請參閱 `LICENSE.md`、`PROVENANCE.json` 與 `@mailwoman/neural-weights-cjk`。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼共享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
