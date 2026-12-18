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
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman SentencePiece 分詞器 v0.6.0-a0（已棄用）

> **已棄用**：此獨立 SentencePiece 分詞器曾用於早期 `v0.5.x` 版本的 Mailwoman（2026 年 5 月），現僅為歷史重現目的保留於此。
>
> - 目前的拉丁文與全球版本（`v12.0.0`）在 UTF-8 碼元視窗上採用多尺度 **byte-CNN 主幹**，不需要 SentencePiece 分詞器：請見 [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)。
> - 目前的 CJK 版本（`v0.0.3`）採用封裝固定的 4,451 字元詞彙表（`char-vocab.json`）：請見 [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)。
> - 在瀏覽器中試用目前模型：[`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)。

專為 v0.5 系列地址解析訓練的多文字 SentencePiece 分詞器。在 CJK、韓文、泰文與阿拉伯文字上達到 **0% 位元組回退（byte-fallback）**（較先前分詞器的 36–75% 下降）。

- **原始碼**：https://github.com/sister-software/mailwoman
- **授權條款**：`AGPL-3.0-only OR LicenseRef-Commercial`

## 訓練資料

來自 Who's On First、涵蓋 7 個國家的 2.19 百萬筆地名紀錄：

| 文字分組                            | 行數    |
| ----------------------------------- | ------- |
| 拉丁文 (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| 中文 (zho)                          | 500,000 |
| 西里爾文 (rus/ukr/bul/srp)          | 468,111 |
| 阿拉伯文 (ara/fas/urd)              | 285,109 |
| 日文 (jpn)                          | 183,219 |
| 韓文 (kor)                          | 94,414  |
| 其他 (tha/hin/ben/heb/ell)          | 160,407 |

## 格式

| 欄位           | 值                              |
| -------------- | ------------------------------- |
| 演算法         | SentencePiece unigram           |
| 詞彙表大小     | 48,000                          |
| 字元涵蓋率     | 0.9999                          |
| Byte-fallback  | 啟用                            |
| 拆分數字       | false                           |
| 使用者自訂符號 | 64（美國州縮寫 + 郵遞區號格式） |
| 模型大小       | 1.0 MB                          |

## Byte-fallback 比率

於 12 筆高難度多文字地址範例上的量測結果：

| 文字     | 舊版 (v0.5.0-a1) | 本分詞器 (v0.6.0-a0) |
| -------- | ---------------- | -------------------- |
| 中文     | 50–75%           | **0%**               |
| 日文     | 58–60%           | **0%**               |
| 韓文     | 41%              | **0%**               |
| 泰文     | 30%              | **0%**               |
| 阿拉伯文 | 0%               | 0%                   |
| 拉丁文   | 0%               | 0%                   |
| **總計** | **36.6%**        | **0.0%**             |

## 使用方式

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## 檔案清單

| 檔案              | 說明                                                                |
| ----------------- | ------------------------------------------------------------------- |
| `tokenizer.model` | SentencePiece 二進位檔（以 `spm.SentencePieceProcessor.load` 載入） |
| `tokenizer.vocab` | 純文字詞彙清單（每行一個詞元與分數）                                |
| `model_card.json` | 訓練溯源中繼資料（SHA-256、訓練行數等）                             |
