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
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman SentencePiece Tokenizer v0.6.0-a0 (Veraltet)

> **Veraltet**: Dieser eigenständige SentencePiece-Tokenizer wurde in frühen `v0.5.x`-Versionen von Mailwoman (Mai 2026) verwendet und wird hier ausschließlich zur historischen Reproduzierbarkeit aufbewahrt.
>
> - Aktuelle lateinische und globale Versionen (`v12.0.0`) verwenden einen mehrskaligen **Byte-CNN-Stem** über UTF-8-Codeeinheitsfenster und benötigen keinen SentencePiece-Tokenizer: siehe [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us).
> - Aktuelle CJK-Versionen (`v0.0.3`) verwenden ein festes Vokabular mit 4,451 Zeichen (`char-vocab.json`): siehe [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk).
> - Probieren Sie die aktuellen Modelle im Browser aus: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

Mehrschriftlicher SentencePiece-Tokenizer, trainiert für das Adressparsing in der v0.5-Linie. Erreichte **0% Byte-Fallback** auf CJK-, koreanischen, thailändischen und arabischen Schriften (gegenüber 36–75% bei früheren Tokenizern).

- **Quellcode**: https://github.com/sister-software/mailwoman
- **Lizenz**: `AGPL-3.0-only OR LicenseRef-Commercial`

## Trainingsdaten

2.19 Millionen Ortsnameneinträge aus Who's On First aus 7 Ländern:

| Schriftgruppe                           | Zeilen  |
| --------------------------------------- | ------- |
| Lateinisch (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| Chinesisch (zho)                        | 500,000 |
| Kyrillisch (rus/ukr/bul/srp)            | 468,111 |
| Arabisch (ara/fas/urd)                  | 285,109 |
| Japanisch (jpn)                         | 183,219 |
| Koreanisch (kor)                        | 94,414  |
| Sonstige (tha/hin/ben/heb/ell)          | 160,407 |

## Format

| Feld                       | Wert                                                |
| -------------------------- | --------------------------------------------------- |
| Algorithmus                | SentencePiece unigram                               |
| Vokabulargröße             | 48,000                                              |
| Zeichenabdeckung           | 0.9999                                              |
| Byte-Fallback              | aktiviert                                           |
| Ziffern aufteilen          | false                                               |
| Benutzerdefinierte Symbole | 64 (US-Bundesstaatenkürzel + Postleitzahlenformate) |
| Modellgröße                | 1.0 MB                                              |

## Byte-Fallback-Raten

Gemessen an 12 anspruchsvollen mehrschriftlichen Adressbeispielen:

| Schrift      | Alt (v0.5.0-a1) | Dieser Tokenizer (v0.6.0-a0) |
| ------------ | --------------- | ---------------------------- |
| Chinesisch   | 50–75%          | **0%**                       |
| Japanisch    | 58–60%          | **0%**                       |
| Koreanisch   | 41%             | **0%**                       |
| Thailändisch | 30%             | **0%**                       |
| Arabisch     | 0%              | 0%                           |
| Lateinisch   | 0%              | 0%                           |
| **Gesamt**   | **36.6%**       | **0.0%**                     |

## Verwendung

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## Dateien

| Datei             | Beschreibung                                                           |
| ----------------- | ---------------------------------------------------------------------- |
| `tokenizer.model` | SentencePiece-Binärdatei (laden mit `spm.SentencePieceProcessor.load`) |
| `tokenizer.vocab` | Klartext-Vokabularliste (ein Teilwort pro Zeile, mit Bewertung)        |
| `model_card.json` | Metadaten zur Trainingsherkunft (SHA-256, Trainingszeilen usw.)        |
