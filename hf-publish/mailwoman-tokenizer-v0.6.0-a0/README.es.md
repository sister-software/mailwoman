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
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Mailwoman SentencePiece Tokenizer v0.6.0-a0 (Obsoleto)

> **Obsoleto**: Este tokenizador SentencePiece independiente se utilizó en las primeras versiones `v0.5.x` de Mailwoman (mayo de 2026) y se conserva aquí únicamente por reproducibilidad histórica.
>
> - Las versiones actuales latinas y globales (`v12.0.0`) utilizan un **tallo CNN de bytes** multiescala sobre ventanas de unidades de código UTF-8 y no requieren tokenizador SentencePiece: véase [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us).
> - Las versiones actuales CJK (`v0.0.3`) utilizan un vocabulario cerrado de 4,451 caracteres (`char-vocab.json`): véase [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk).
> - Pruebe los modelos actuales en su navegador: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

Tokenizador SentencePiece multiescritura entrenado para el análisis de direcciones en la línea v0.5. Logró **0% de respaldo a bytes (byte-fallback)** en escrituras CJK, coreana, tailandesa y árabe (frente al 36–75% en tokenizadores anteriores).

- **Código fuente**: https://github.com/sister-software/mailwoman
- **Licencia**: `AGPL-3.0-only OR LicenseRef-Commercial`

## Datos utilizados para el entrenamiento

2.19 millones de registros de topónimos procedentes de Who's On First en 7 países:

| Grupo de escritura                  | Líneas  |
| ----------------------------------- | ------- |
| Latino (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| Chino (zho)                         | 500,000 |
| Cirílico (rus/ukr/bul/srp)          | 468,111 |
| Árabe (ara/fas/urd)                 | 285,109 |
| Japonés (jpn)                       | 183,219 |
| Coreano (kor)                       | 94,414  |
| Otros (tha/hin/ben/heb/ell)         | 160,407 |

## Formato

| Campo                          | Valor                                                       |
| ------------------------------ | ----------------------------------------------------------- |
| Algoritmo                      | SentencePiece unigram                                       |
| Tamaño del vocabulario         | 48,000                                                      |
| Cobertura de caracteres        | 0.9999                                                      |
| Byte-fallback                  | habilitado                                                  |
| Dividir dígitos                | false                                                       |
| Símbolos definidos por usuario | 64 (abreviaturas de estados de EE. UU. + formatos postales) |
| Tamaño del modelo              | 1.0 MB                                                      |

## Tasas de byte-fallback

Medido en 12 ejemplos difíciles de direcciones multiescritura:

| Escritura    | Anterior (v0.5.0-a1) | Este tokenizador (v0.6.0-a0) |
| ------------ | -------------------- | ---------------------------- |
| Chino        | 50–75%               | **0%**                       |
| Japonés      | 58–60%               | **0%**                       |
| Coreano      | 41%                  | **0%**                       |
| Tailandés    | 30%                  | **0%**                       |
| Árabe        | 0%                   | 0%                           |
| Latino       | 0%                   | 0%                           |
| **Agregado** | **36.6%**            | **0.0%**                     |

## Uso

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## Archivos

| Archivo           | Descripción                                                              |
| ----------------- | ------------------------------------------------------------------------ |
| `tokenizer.model` | Binario de SentencePiece (cargar con `spm.SentencePieceProcessor.load`)  |
| `tokenizer.vocab` | Listado de vocabulario en texto plano (una pieza por línea, con puntaje) |
| `model_card.json` | Metadatos de procedencia del entrenamiento (SHA-256, líneas, etc.)       |
