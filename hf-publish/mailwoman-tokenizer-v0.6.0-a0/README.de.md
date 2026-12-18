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
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-active.svg" alt="Deutsch"></a>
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
