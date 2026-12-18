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
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Mailwoman Famous Places 评估集（v0）

一个冻结的 760 行多语言评估基准，涵盖主权国家首都、世界地标及自然景观（国家公园、瀑布、峡谷和间歇泉），每条地名最多提供三种表层形式：纯英文（`en`）、英文加国家名称（`en-country`）以及本地文字或语言（`local`）。

该数据集是 [sister-software/mailwoman](https://github.com/sister-software/mailwoman) 中 `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` 的 Parquet 导出版本。

- **在该数据集上评估的模型**：[`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)（`v12.0.0` 在容差范围内命中 668 / 760，87.9%）
- **浏览器演示**：[`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **许可证**：`CC0-1.0`

## 模式定义

| 列名               | 类型                | 说明                                                                                |
| ------------------ | ------------------- | ----------------------------------------------------------------------------------- |
| `input`            | `string`            | 传给解析器或地理编码器的原始查询字符串                                              |
| `expected_tag`     | `string`            | 主成分标签（首都为 `locality`，地标与自然景观为 `venue`）                           |
| `expected_primary` | `string`            | 主成分的预期值                                                                      |
| `expected_country` | `string` (nullable) | 当 `form == "en-country"` 时的预期 `country` 成分                                   |
| `components_json`  | `string`            | 预期成分的规范 JSON 对象（`{"locality": ...}` 或 `{"venue": ...}`）                 |
| `qid`              | `string`            | Wikidata 实体标识符（例如 `Q64`、`Q243`）                                           |
| `kind`             | `string`            | 选取分组（`capital`、`landmark`、`national-park`、`waterfall`、`canyon`、`geyser`） |
| `form`             | `string`            | 表层形式（`en`、`en-country`、`local`）                                             |
| `country`          | `string` (nullable) | ISO 3166-1 alpha-2 国家代码                                                         |
| `lat`              | `float64`           | Wikidata `P625` 纬度（WGS84）                                                       |
| `lon`              | `float64`           | Wikidata `P625` 经度（WGS84）                                                       |
| `tolerance_m`      | `int64`             | 评估距离容差（单位：米；地标为 5,000 m，首都为 15,000 m，自然景观为 50,000 m）      |

## 来源与权利

每个实体、多语言标签（`rdfs:label`）、国家代码（`P297`）和坐标（`P625`）均查询自 [Wikidata Query Service](https://query.wikidata.org/)。Wikidata 以 **CC0 1.0 Universal** 将其结构化数据奉献至公有领域。用于 `en-country` 表层形式的常见英文国家名称来自 Mailwoman 的 ISO 3166-1 国家表层名称表。本数据集不包含任何 OpenStreetMap、GeoNames 或专有地址数据。

## 用法

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
