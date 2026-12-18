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
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
