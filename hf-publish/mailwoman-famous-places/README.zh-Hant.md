---
license: cc0-1.0
language:
  - en
  - fr
  - es
  - de
  - it
  - pt
  - ru
  - ja
  - zh
  - ar
task_categories:
  - token-classification
  - text-classification
tags:
  - address-parsing
  - geocoding
  - evaluation
  - benchmark
  - wikidata
  - mailwoman
pretty_name: Mailwoman Famous Places Evaluation Set (v0)
size_categories:
  - n<1K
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

# Mailwoman Famous Places 評估集（v0）

一個凍結的 760 列多語言評估基準，涵蓋主權國家首都、世界地標及自然景觀（國家公園、瀑布、峽谷與間歇泉），每筆地名最多以三種表層形式呈現：純英文（`en`）、英文加國家名稱（`en-country`）以及在地文字或語言（`local`）。

此資料集為 [sister-software/mailwoman](https://github.com/sister-software/mailwoman) 中 `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` 的 Parquet 匯出版本。

- **在此資料集上評估的模型**：[`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)（`v12.0.0` 在容差範圍內命中 668 / 760，87.9%）
- **瀏覽器示範**：[`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **授權條款**：`CC0-1.0`

## 資料結構

| 欄位               | 型別                | 說明                                                                                |
| ------------------ | ------------------- | ----------------------------------------------------------------------------------- |
| `input`            | `string`            | 傳入解析器或地理編碼器的原始查詢字串                                                |
| `expected_tag`     | `string`            | 主要元件標籤（首都為 `locality`，地標與自然景觀為 `venue`）                         |
| `expected_primary` | `string`            | 主要元件的預期值                                                                    |
| `expected_country` | `string` (nullable) | 當 `form == "en-country"` 時的預期 `country` 元件                                   |
| `components_json`  | `string`            | 預期元件的標準 JSON 物件（`{"locality": ...}` 或 `{"venue": ...}`）                 |
| `qid`              | `string`            | Wikidata 實體識別碼（例如 `Q64`、`Q243`）                                           |
| `kind`             | `string`            | 選取分組（`capital`、`landmark`、`national-park`、`waterfall`、`canyon`、`geyser`） |
| `form`             | `string`            | 表層形式（`en`、`en-country`、`local`）                                             |
| `country`          | `string` (nullable) | ISO 3166-1 alpha-2 國家代碼                                                         |
| `lat`              | `float64`           | Wikidata `P625` 緯度（WGS84）                                                       |
| `lon`              | `float64`           | Wikidata `P625` 經度（WGS84）                                                       |
| `tolerance_m`      | `int64`             | 評估距離容差（單位：公尺；地標為 5,000 m，首都為 15,000 m，自然景觀為 50,000 m）    |

## 來源與權利

每個實體、多語言標籤（`rdfs:label`）、國家代碼（`P297`）與座標（`P625`）皆查詢自 [Wikidata Query Service](https://query.wikidata.org/)。Wikidata 以 **CC0 1.0 Universal** 將其結構化資料釋出至公有領域。用於 `en-country` 表層形式的常見英文國家名稱取自 Mailwoman 的 ISO 3166-1 國家表層名稱表。本資料集未納入任何 OpenStreetMap、GeoNames 或專有地址資料。

## 使用方式

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
