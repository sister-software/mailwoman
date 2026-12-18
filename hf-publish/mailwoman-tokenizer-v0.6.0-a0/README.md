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
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Mailwoman SentencePiece Tokenizer v0.6.0-a0 (Deprecated)

> **Deprecated**: This standalone SentencePiece tokenizer was used by early `v0.5.x` Mailwoman releases (May 2026) and is kept here only for historical reproducibility.
>
> - Current Latin and global releases (`v12.0.0`) use a multi-scale **byte-CNN stem** over UTF-8 code-unit windows and require no SentencePiece tokenizer: see [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us).
> - Current CJK releases (`v0.0.3`) use a sealed 4,451-character vocabulary (`char-vocab.json`): see [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk).
> - Try the current models in your browser: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

Multi-script SentencePiece tokenizer trained for address parsing in the v0.5 line. Achieved **0% byte-fallback** on CJK, Korean, Thai, and Arabic scripts (down from 36–75% on prior tokenizers).

- **Source**: https://github.com/sister-software/mailwoman
- **License**: `AGPL-3.0-only OR LicenseRef-Commercial`

## Data used for training

2.19 million place-name records from Who's On First across 7 countries:

| Script group                       | Lines   |
| ---------------------------------- | ------- |
| Latin (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| Chinese (zho)                      | 500,000 |
| Cyrillic (rus/ukr/bul/srp)         | 468,111 |
| Arabic (ara/fas/urd)               | 285,109 |
| Japanese (jpn)                     | 183,219 |
| Korean (kor)                       | 94,414  |
| Other (tha/hin/ben/heb/ell)        | 160,407 |

## Format

| Field                | Value                                          |
| -------------------- | ---------------------------------------------- |
| Algorithm            | SentencePiece unigram                          |
| Vocabulary size      | 48,000                                         |
| Character coverage   | 0.9999                                         |
| Byte-fallback        | enabled                                        |
| Split digits         | false                                          |
| User-defined symbols | 64 (US state abbreviations + postcode formats) |
| Model size           | 1.0 MB                                         |

## Byte-fallback rates

Measured on 12 hard multi-script address examples:

| Script        | Old (v0.5.0-a1) | This tokenizer (v0.6.0-a0) |
| ------------- | --------------- | -------------------------- |
| Chinese       | 50–75%          | **0%**                     |
| Japanese      | 58–60%          | **0%**                     |
| Korean        | 41%             | **0%**                     |
| Thai          | 30%             | **0%**                     |
| Arabic        | 0%              | 0%                         |
| Latin         | 0%              | 0%                         |
| **Aggregate** | **36.6%**       | **0.0%**                   |

## Usage

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## Files

| File              | Description                                                        |
| ----------------- | ------------------------------------------------------------------ |
| `tokenizer.model` | SentencePiece binary (load with `spm.SentencePieceProcessor.load`) |
| `tokenizer.vocab` | Plain-text vocabulary listing (one piece per line, with score)     |
| `model_card.json` | Metadata about training provenance (SHA-256, training lines, etc.) |
