---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
  - ar
  - ru
  - th
library_name: sentencepiece
tags:
  - deprecated
  - tokenizer
  - sentencepiece
  - multi-script
  - address-parsing
  - mailwoman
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

# Mailwoman SentencePiece トークナイザー v0.6.0-a0（非推奨）

> **非推奨**: この単体 SentencePiece トークナイザーは初期の `v0.5.x` 系 Mailwoman リリース（2026 年 5 月）で使用されていたもので、履歴の再現性確保のためだけにここへ残されています。
>
> - 現行のラテン文字・グローバル向けリリース（`v12.0.0`）は UTF-8 コード単位ウィンドウ上のマルチスケール **byte-CNN ステム** を使用しており、SentencePiece トークナイザーは不要です。[`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) を参照してください。
> - 現行の CJK リリース（`v0.0.3`）は固定の 4,451 文字語彙（`char-vocab.json`）を使用します。[`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk) を参照してください。
> - 現行モデルはブラウザで試せます：[`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)。

v0.5 系統の住所解析向けに学習したマルチスクリプト SentencePiece トークナイザーです。CJK、韓国語、タイ語、アラビア文字において **0% バイトフォールバック**（従来トークナイザーの 36–75% から改善）を達成しました。

- **ソースコード**: https://github.com/sister-software/mailwoman
- **ライセンス**: `AGPL-3.0-only OR LicenseRef-Commercial`

## 学習に使用したデータ

Who's On First から抽出した 7 か国・2.19 百万件の地名レコード：

| 文字グループ                            | 行数    |
| --------------------------------------- | ------- |
| ラテン文字 (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| 中国語 (zho)                            | 500,000 |
| キリル文字 (rus/ukr/bul/srp)            | 468,111 |
| アラビア文字 (ara/fas/urd)              | 285,109 |
| 日本語 (jpn)                            | 183,219 |
| 韓国語 (kor)                            | 94,414  |
| その他 (tha/hin/ben/heb/ell)            | 160,407 |

## 仕様

| 項目             | 値                              |
| ---------------- | ------------------------------- |
| アルゴリズム     | SentencePiece unigram           |
| 語彙サイズ       | 48,000                          |
| 文字カバー率     | 0.9999                          |
| Byte-fallback    | 有効                            |
| 数字の分割       | false                           |
| ユーザー定義記号 | 64（米国州略称 + 郵便番号形式） |
| モデルサイズ     | 1.0 MB                          |

## バイトフォールバック率

12 件の高難度マルチスクリプト住所例で計測：

| 文字         | 旧版 (v0.5.0-a1) | 本トークナイザー (v0.6.0-a0) |
| ------------ | ---------------- | ---------------------------- |
| 中国語       | 50–75%           | **0%**                       |
| 日本語       | 58–60%           | **0%**                       |
| 韓国語       | 41%              | **0%**                       |
| タイ語       | 30%              | **0%**                       |
| アラビア文字 | 0%               | 0%                           |
| ラテン文字   | 0%               | 0%                           |
| **合計**     | **36.6%**        | **0.0%**                     |

## 使い方

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## ファイル一覧

| ファイル          | 説明                                                               |
| ----------------- | ------------------------------------------------------------------ |
| `tokenizer.model` | SentencePiece バイナリ（`spm.SentencePieceProcessor.load` で読込） |
| `tokenizer.vocab` | プレーンテキスト語彙一覧（1 行 1 ピース、スコア付き）              |
| `model_card.json` | 学習来歴メタデータ（SHA-256、学習行数など）                        |
