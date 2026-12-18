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
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman WOF ガゼッティア

[Who's On First](https://whosonfirst.org/) に由来する、住所解析向けの多ロケール行政階層ガゼッティアです。統合 SQLite データベースと、高速なインプロセス地名参照のためのロケール別 FST（有限状態トランスデューサ）バイナリ 7 種を収録しています。

- **ソースコード**: https://github.com/sister-software/mailwoman
- **ビルドパイプライン**: [WAL + Freeze 設計概要](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **ライセンス**: CC-BY-4.0（アップストリーム WOF から継承）

## 内容

### `admin-global-priority.db` (1.09 GB)

7 つの優先国を対象とした統合 SQLite データベースです。そのまま差し替えて利用できるよう、公式 geocode.earth WOF 配布版と同一のスキーマを採用しています。

| テーブル                            | 行数       |
| ----------------------------------- | ---------- |
| `spr`（単一地名レコード）           | 1,288,749  |
| `names`（多言語表記バリエーション） | 10,233,886 |
| `concordances`（ソース横断 ID）     | 2,156,440  |
| `place_population`                  | 220,469    |

対象国: US（449K 地名）、CN（680K）、FR（231K）、DE（189K）、GB（73K）、JP（63K）、KR（54K）。

### `fst/fst-{locale}.bin` — ロケール別 FST ガゼッティア

ニューラル分類器 [mailwoman](https://huggingface.co/sister-software/mailwoman-en-us) における Viterbi 出力事前確率として使用する、事前ビルド済みの FST ガゼッティアです。各 FST はグローバル SQLite から全言語の名称バリエーションを用いて構築されています（CJK、キリル文字、アラビア文字、タイ文字に対応）。

| ロケール | ファイル        | サイズ  | 状態数 | 地名数 |
| -------- | --------------- | ------- | ------ | ------ |
| en-US    | `fst-en-us.bin` | 20.9 MB | 160K   | 449K   |
| en-GB    | `fst-en-gb.bin` | 3.7 MB  | 33K    | 73K    |
| fr-FR    | `fst-fr-fr.bin` | 10.2 MB | 72K    | 231K   |
| ja-JP    | `fst-ja-jp.bin` | 13.0 MB | 116K   | 63K    |
| ko-KR    | `fst-ko-kr.bin` | 7.1 MB  | 55K    | 54K    |
| zh-CN    | `fst-zh-cn.bin` | 92.5 MB | 589K   | 680K   |
| de-DE    | `fst-de-de.bin` | 8.1 MB  | 70K    | 189K   |

バイナリ形式: V4（状態ごとの u32 エッジ／地名カウント）。デコーダ: `@mailwoman/resolver-wof-sqlite/fst-serialize`。

## マルチスクリプト対応

トークン正規化では、ASCII 専用パターンではなく Unicode プロパティエスケープ（`/[\p{P}\p{S}]/gu`）を使用しています。CJK クエリも動作します:

| クエリ | 最上位一致                     |
| ------ | ------------------------------ |
| 東京   | region Tokyo (importance 0.98) |
| 北京   | region Beijing (1.00)          |
| 서울   | region Seoul (0.95)            |
| 大阪   | region Osaka (0.94)            |
| パリ   | region Paris (0.79)            |
| москва | locality Moscow                |

## ビルド来歴

| 項目                      | 値                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| ソース                    | Who's On First 行政リポジトリ（`gh repo list whosonfirst-data --limit 1000` でクローン） |
| ビルドスクリプト          | `scripts/build-unified-wof.ts`                                                           |
| ビルドパイプライン        | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                        |
| 処理した GeoJSON ファイル | 1,743,963（代替ジオメトリ除外）                                                          |
| ビルド時間                | 単一ワークステーションで 185s                                                            |

## 使用方法（JavaScript）

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## 使用方法（SQLite 直接利用）

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## 更新

アップストリーム WOF の変更に応じて定期的に再ビルドされます。タグ付きバージョンではビルド時点のソースリポジトリのコミットハッシュを記録しています。

## ライセンス

CC-BY-4.0。再配布の際は Who's On First への帰属表示と https://whosonfirst.org/ へのリンクを記載してください。
