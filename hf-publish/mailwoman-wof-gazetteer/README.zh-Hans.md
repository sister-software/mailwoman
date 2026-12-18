---
license: cc-by-4.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
task_categories:
  - token-classification
  - text-classification
tags:
  - gazetteer
  - address-parsing
  - whosonfirst
  - wof
  - mailwoman
  - multi-script
pretty_name: Mailwoman WOF Gazetteer
size_categories:
  - 1M<n<10M
---

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman WOF 地名录

面向地址解析的多区域行政层级地名录，衍生自 [Who's On First](https://whosonfirst.org/)。提供统一的 SQLite 数据库以及七个按区域划分的 FST（有限状态转换器）二进制文件，用于进程内快速地名检索。

- **源代码**：https://github.com/sister-software/mailwoman
- **构建流水线**：[WAL + Freeze 设计简报](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **许可证**：CC-BY-4.0（继承自上游 WOF）

## 内容

### `admin-global-priority.db` (1.09 GB)

面向 7 个优先国家的统一 SQLite 数据库。表结构与官方 geocode.earth WOF 发行版保持一致，可直接替代使用。

| 表名                               | 行数       |
| ---------------------------------- | ---------- |
| `spr`（单一地点记录）              | 1,288,749  |
| `names`（多语言名称变体）          | 10,233,886 |
| `concordances`（跨数据源 ID 映射） | 2,156,440  |
| `place_population`                 | 220,469    |

覆盖国家：US（449K 地点）、CN（680K）、FR（231K）、DE（189K）、GB（73K）、JP（63K）、KR（54K）。

### `fst/fst-{locale}.bin` — 按区域划分的 FST 地名录

预构建的 FST 地名录，用作 [mailwoman](https://huggingface.co/sister-software/mailwoman-en-us) 神经分类器中的维特比发射先验。每个 FST 均基于全球 SQLite 数据库及其全语言名称变体构建（支持 CJK、西里尔文、阿拉伯文和泰文）。

| 区域  | 文件            | 大小    | 状态数 | 地点数 |
| ----- | --------------- | ------- | ------ | ------ |
| en-US | `fst-en-us.bin` | 20.9 MB | 160K   | 449K   |
| en-GB | `fst-en-gb.bin` | 3.7 MB  | 33K    | 73K    |
| fr-FR | `fst-fr-fr.bin` | 10.2 MB | 72K    | 231K   |
| ja-JP | `fst-ja-jp.bin` | 13.0 MB | 116K   | 63K    |
| ko-KR | `fst-ko-kr.bin` | 7.1 MB  | 55K    | 54K    |
| zh-CN | `fst-zh-cn.bin` | 92.5 MB | 589K   | 680K   |
| de-DE | `fst-de-de.bin` | 8.1 MB  | 70K    | 189K   |

二进制格式：V4（每个状态包含 u32 边数/地点数）。解码器：`@mailwoman/resolver-wof-sqlite/fst-serialize`。

## 多文字支持

词元归一化使用 Unicode 属性转义（`/[\p{P}\p{S}]/gu`），而非仅限 ASCII 的匹配模式。支持 CJK 查询：

| 查询   | 最佳匹配                       |
| ------ | ------------------------------ |
| 東京   | region Tokyo (importance 0.98) |
| 北京   | region Beijing (1.00)          |
| 서울   | region Seoul (0.95)            |
| 大阪   | region Osaka (0.94)            |
| パリ   | region Paris (0.79)            |
| москва | locality Moscow                |

## 构建来源

| 字段                | 值                                                                                |
| ------------------- | --------------------------------------------------------------------------------- |
| 来源                | Who's On First 行政仓库（通过 `gh repo list whosonfirst-data --limit 1000` 克隆） |
| 构建脚本            | `scripts/build-unified-wof.ts`                                                    |
| 构建流水线          | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                 |
| 处理的 GeoJSON 文件 | 1,743,963（已排除备用几何体）                                                     |
| 构建耗时            | 单台工作站 185s                                                                   |

## 用法（JavaScript）

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## 用法（直接查询 SQLite）

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## 更新

随上游 WOF 变更定期重新构建。带标签的版本记录构建时源仓库的提交哈希。

## 许可证

CC-BY-4.0。重新分发时，请注明归属 Who's On First 并链接至 https://whosonfirst.org/。
