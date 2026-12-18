---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
---

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Sister Software

Sister Software 開發 [**Mailwoman**](https://github.com/sister-software/mailwoman)，一個經過校準、檢索增強的神經網路郵政地址解析器與開放資料地理編碼器，可在 Node.js 中本機執行，也能透過 ONNX Runtime Web 直接在瀏覽器中運行。

- **互動式地圖與完整地理編碼器**：[earth.mailwoman.post](https://earth.mailwoman.post)
- **Hugging Face 上的純解析瀏覽器示範**：[sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **文件**：[mailwoman.post/docs](https://mailwoman.post/docs)
- **原始碼**：[github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**：[`mailwoman`](https://www.npmjs.com/package/mailwoman)

## 模型

| 儲存庫                                                                                      | 發行版本                | 架構                                                        | 涵蓋範圍                                 |
| ------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8 層 RoPE/RelPos + CRF (21.9 MiB int8 ONNX) | 涵蓋 143+ 個國家的全球與拉丁字母郵政地址 |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | 字元視窗 Transformer (29.8 MiB fp32 ONNX, 4,451 個字元)     | 日本、韓國、台灣與中國地址               |

兩個模型皆採 **`AGPL-3.0-only OR LicenseRef-Commercial`** 雙重授權。商業授權由 Nirrius LLC (d/b/a Sister Software) 於 [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01) 授予。

## 開放資料集與 ODbL 1.0 Section 4.6 要約

| 資料集                                                                                                                             | 授權條款    | 說明                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------- |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Mailwoman 候選地名錄中的 Overture Divisions 獨立部分 (ODbL 1.0 section 4.6 offer) |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | 衍生自 OpenStreetMap 的 Parquet 訓練擷取資料 (ODbL 1.0 section 4.6(a) offer)      |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | 來自候選地名錄的北愛爾蘭 BT 單位郵遞區號資料列 (ODbL 1.0 section 4.6(a) offer)    |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | 衍生自 Wikidata 的 760 筆查詢多語言評測集，涵蓋世界首都、地標與自然景觀           |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | 涵蓋 7 個國家的歷史 Who's On First 行政地名錄與各區域 FST 二進位檔                |
