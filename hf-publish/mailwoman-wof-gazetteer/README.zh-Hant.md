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
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman WOF 地名錄

用於地址解析的多區域行政階層地名錄，衍生自 [Who's On First](https://whosonfirst.org/)。隨附單一統一 SQLite 資料庫以及七個按區域劃分的 FST（有限狀態轉換器）二進位檔，供處理程序內快速查詢地名使用。

- **原始碼**：https://github.com/sister-software/mailwoman
- **建置管線**：[WAL + Freeze 設計簡報](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **授權條款**：CC-BY-4.0（承襲自上游 WOF）

## 內容

### `admin-global-priority.db` (1.09 GB)

涵蓋 7 個優先國家的統一 SQLite 資料庫。資料表結構與官方 geocode.earth WOF 發行版一致，可直接替換相容。

| 資料表                           | 資料列數   |
| -------------------------------- | ---------- |
| `spr`（單一地點紀錄）            | 1,288,749  |
| `names`（多語言名稱變體）        | 10,233,886 |
| `concordances`（跨來源 ID 對照） | 2,156,440  |
| `place_population`               | 220,469    |

涵蓋國家：US（449K 地點）、CN（680K）、FR（231K）、DE（189K）、GB（73K）、JP（63K）、KR（54K）。

### `fst/fst-{locale}.bin` — 按區域劃分的 FST 地名錄

預先建置的 FST 地名錄，用作 [mailwoman](https://huggingface.co/sister-software/mailwoman-en-us) 神經網路分類器中的 Viterbi 發射先驗。每個 FST 均從全球 SQLite 資料庫搭配所有語言的名稱變體建置而成（支援 CJK、西里爾文、阿拉伯文與泰文）。

| 區域  | 檔案            | 大小    | 狀態數 | 地點數 |
| ----- | --------------- | ------- | ------ | ------ |
| en-US | `fst-en-us.bin` | 20.9 MB | 160K   | 449K   |
| en-GB | `fst-en-gb.bin` | 3.7 MB  | 33K    | 73K    |
| fr-FR | `fst-fr-fr.bin` | 10.2 MB | 72K    | 231K   |
| ja-JP | `fst-ja-jp.bin` | 13.0 MB | 116K   | 63K    |
| ko-KR | `fst-ko-kr.bin` | 7.1 MB  | 55K    | 54K    |
| zh-CN | `fst-zh-cn.bin` | 92.5 MB | 589K   | 680K   |
| de-DE | `fst-de-de.bin` | 8.1 MB  | 70K    | 189K   |

二進位格式：V4（每個狀態包含 u32 邊數／地點數）。解碼器：`@mailwoman/resolver-wof-sqlite/fst-serialize`。

## 多文字系統支援

詞元正規化採用 Unicode 屬性跳脫（`/[\p{P}\p{S}]/gu`），而非僅限 ASCII 的樣式。CJK 查詢皆可正常運作：

| 查詢   | 最佳比對                       |
| ------ | ------------------------------ |
| 東京   | region Tokyo (importance 0.98) |
| 北京   | region Beijing (1.00)          |
| 서울   | region Seoul (0.95)            |
| 大阪   | region Osaka (0.94)            |
| パリ   | region Paris (0.79)            |
| москва | locality Moscow                |

## 建置來源

| 欄位                | 值                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------- |
| 來源                | Who's On First 行政儲存庫（透過 `gh repo list whosonfirst-data --limit 1000` 複製） |
| 建置腳本            | `scripts/build-unified-wof.ts`                                                      |
| 建置管線            | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                   |
| 處理的 GeoJSON 檔案 | 1,743,963（排除替代幾何圖形）                                                       |
| 建置時間            | 單一工作站 185s                                                                     |

## 使用方式（JavaScript）

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## 使用方式（直接查詢 SQLite）

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## 更新

隨上游 WOF 變動定期重新建置。加上標籤的版本會記錄建置當下來源儲存庫的 commit 雜湊值。

## 授權條款

CC-BY-4.0。重新散布時，請標註來源 Who's On First 並附上 https://whosonfirst.org/ 連結。
