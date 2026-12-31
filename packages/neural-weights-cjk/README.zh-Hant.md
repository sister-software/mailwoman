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

# @mailwoman/neural-weights-cjk

適用於 [Mailwoman](https://mailwoman.post) 的基礎字元級神經地址解析器權重，以單一模型涵蓋日文、韓文、繁體中文（台灣）與簡體中文文字。此純資料套件採用直接的 Unicode 字元詞表，不需 SentencePiece 分詞器，並作為 `@mailwoman/neural-weights-ja-jp` 與 `@mailwoman/neural-weights-zh-cn` 的基礎權重套件。

## 安裝

預設的全域 `@mailwoman/neural-weights-en-us` 位元組主幹（byte-stem）模型已在內建 Rust 執行環境上原生支援 CJK 文字，無須安裝 `onnxruntime-node`。僅在您明確指定使用獨立 CJK 字元圖時，才需要安裝此舊版字元級權重套件與選用的 peer 相依套件 `onnxruntime-node`：

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
```

## 用法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## 此套件包含的內容

- **字元級 ONNX 模型：** `model.onnx`，共用於日文、韓文與中文解析，無須外部通道輸入。
- **字元詞表：** `char-vocab.json`，直接對應 Unicode 碼位，無須 SentencePiece 分詞器。
- **中繼資料與來源資訊：** `model-card.json`、`PROVENANCE.json` 與 `LICENSE.md`。

## 資料來源與署名

此模型的訓練資料納入公開的地址與行政區劃登記資料：

- **日本：** 地址資料 © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/)，行政區名稱來自 Who's On First (https://whosonfirst.org/docs/licenses/)，法人編號資料來自 National Tax Agency Corporate Number Publication Site（国税庁 法人番号公表サイト）。
- **南韓：** 道路名地址資料（도로명주소, 주소DB）與地方行政許可資料（지방행정인허가데이터）來自 Ministry of the Interior and Safety（행정안전부），依 Korea Open Government License Type 1（공공누리 제1유형）授權。
- **台灣：** 地址資料 © Overture Maps Foundation contributors，來自 OpenAddresses，依 Open Government Data License, Taiwan, v1.0（政府資料開放授權條款－第1版）授權：New Taipei City Government Civil Affairs Bureau、Taichung City Government Civil Affairs Bureau、Kaohsiung City Government Civil Affairs Bureau、Taipei City Government Civil Affairs Bureau、Taoyuan City Government Civil Affairs Bureau、Tainan City Government Civil Affairs Bureau、Changhua County Government Civil Affairs Office、Pingtung County Government、Yunlin County Government、Hsinchu County Civil Affairs Office、Miaoli Civil Affairs Office、Hsinchu City Civil Affairs Office、Keelung City Government Civil Affairs Bureau、Penghu County Government 與 Kinmen County Civil Affairs Office。公司登記資料來自 Ministry of Economic Affairs, Administration for Commerce Development（經濟部商業發展署）。

完整來源詳情請參閱此套件中的 `LICENSE.md` 與 `PROVENANCE.json`。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務 — 請見 [mailwoman.post/license](https://mailwoman.post/license)。
