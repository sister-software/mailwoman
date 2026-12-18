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
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman SentencePiece Tokenizer v0.6.0-a0 (Deprecato)

> **Deprecato**: Questo tokenizer SentencePiece autonomo era utilizzato nelle prime versioni `v0.5.x` di Mailwoman (maggio 2026) ed è mantenuto qui esclusivamente per riproducibilità storica.
>
> - Le attuali versioni latine e globali (`v12.0.0`) utilizzano uno **stem byte-CNN** multiscala su finestre di unità di codice UTF-8 e non richiedono alcun tokenizer SentencePiece: vedere [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us).
> - Le attuali versioni CJK (`v0.0.3`) utilizzano un vocabolario fisso di 4,451 caratteri (`char-vocab.json`): vedere [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk).
> - Prova i modelli attuali nel browser: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

Tokenizer SentencePiece multi-scrittura addestrato per il parsing degli indirizzi nella linea v0.5. Ha raggiunto lo **0% di byte-fallback** sulle scritture CJK, coreana, thailandese e araba (rispetto al 36–75% dei tokenizer precedenti).

- **Codice sorgente**: https://github.com/sister-software/mailwoman
- **Licenza**: `AGPL-3.0-only OR LicenseRef-Commercial`

## Dati utilizzati per l'addestramento

2.19 milioni di record di toponimi da Who's On First in 7 paesi:

| Gruppo di scrittura                 | Righe   |
| ----------------------------------- | ------- |
| Latino (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| Cinese (zho)                        | 500,000 |
| Cirillico (rus/ukr/bul/srp)         | 468,111 |
| Arabo (ara/fas/urd)                 | 285,109 |
| Giapponese (jpn)                    | 183,219 |
| Coreano (kor)                       | 94,414  |
| Altro (tha/hin/ben/heb/ell)         | 160,407 |

## Formato

| Campo                        | Valore                                                 |
| ---------------------------- | ------------------------------------------------------ |
| Algoritmo                    | SentencePiece unigram                                  |
| Dimensione del vocabolario   | 48,000                                                 |
| Copertura dei caratteri      | 0.9999                                                 |
| Byte-fallback                | abilitato                                              |
| Separazione delle cifre      | false                                                  |
| Simboli definiti dall'utente | 64 (sigle degli stati USA + formati di codici postali) |
| Dimensione del modello       | 1.0 MB                                                 |

## Tassi di byte-fallback

Misurati su 12 esempi complessi di indirizzi multi-scrittura:

| Scrittura     | Precedente (v0.5.0-a1) | Questo tokenizer (v0.6.0-a0) |
| ------------- | ---------------------- | ---------------------------- |
| Cinese        | 50–75%                 | **0%**                       |
| Giapponese    | 58–60%                 | **0%**                       |
| Coreano       | 41%                    | **0%**                       |
| Thailandese   | 30%                    | **0%**                       |
| Arabo         | 0%                     | 0%                           |
| Latino        | 0%                     | 0%                           |
| **Aggregato** | **36.6%**              | **0.0%**                     |

## Utilizzo

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## File

| File              | Descrizione                                                                 |
| ----------------- | --------------------------------------------------------------------------- |
| `tokenizer.model` | Binario SentencePiece (caricare con `spm.SentencePieceProcessor.load`)      |
| `tokenizer.vocab` | Elenco del vocabolario in testo semplice (un pezzo per riga, con punteggio) |
| `model_card.json` | Metadati sulla provenienza dell'addestramento (SHA-256, righe, ecc.)        |
