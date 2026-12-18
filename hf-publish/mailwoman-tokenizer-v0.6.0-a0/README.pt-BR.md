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
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman SentencePiece Tokenizer v0.6.0-a0 (Descontinuado)

> **Descontinuado**: Este tokenizador SentencePiece autônomo foi usado nas primeiras versões `v0.5.x` do Mailwoman (maio de 2026) e é mantido aqui apenas para reprodutibilidade histórica.
>
> - As versões latinas e globais atuais (`v12.0.0`) usam um **stem byte-CNN** multiescala sobre janelas de unidades de código UTF-8 e não exigem tokenizador SentencePiece: veja [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us).
> - As versões CJK atuais (`v0.0.3`) usam um vocabulário fixo de 4,451 caracteres (`char-vocab.json`): veja [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk).
> - Experimente os modelos atuais no navegador: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

Tokenizador SentencePiece multiescrita treinado para análise de endereços na linha v0.5. Alcançou **0% de byte-fallback** em escritas CJK, coreana, tailandesa e árabe (ante 36–75% em tokenizadores anteriores).

- **Código-fonte**: https://github.com/sister-software/mailwoman
- **Licença**: `AGPL-3.0-only OR LicenseRef-Commercial`

## Dados usados no treinamento

2.19 milhões de registros de topônimos do Who's On First em 7 países:

| Grupo de escrita                    | Linhas  |
| ----------------------------------- | ------- |
| Latino (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| Chinês (zho)                        | 500,000 |
| Cirílico (rus/ukr/bul/srp)          | 468,111 |
| Árabe (ara/fas/urd)                 | 285,109 |
| Japonês (jpn)                       | 183,219 |
| Coreano (kor)                       | 94,414  |
| Outros (tha/hin/ben/heb/ell)        | 160,407 |

## Formato

| Campo                          | Valor                                                      |
| ------------------------------ | ---------------------------------------------------------- |
| Algoritmo                      | SentencePiece unigram                                      |
| Tamanho do vocabulário         | 48,000                                                     |
| Cobertura de caracteres        | 0.9999                                                     |
| Byte-fallback                  | habilitado                                                 |
| Divisão de dígitos             | false                                                      |
| Símbolos definidos por usuário | 64 (siglas de estados dos EUA + formatos de código postal) |
| Tamanho do modelo              | 1.0 MB                                                     |

## Taxas de byte-fallback

Medido em 12 exemplos difíceis de endereços multiescrita:

| Escrita      | Anterior (v0.5.0-a1) | Este tokenizador (v0.6.0-a0) |
| ------------ | -------------------- | ---------------------------- |
| Chinês       | 50–75%               | **0%**                       |
| Japonês      | 58–60%               | **0%**                       |
| Coreano      | 41%                  | **0%**                       |
| Tailandês    | 30%                  | **0%**                       |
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

## Arquivos

| Arquivo           | Descrição                                                                 |
| ----------------- | ------------------------------------------------------------------------- |
| `tokenizer.model` | Binário SentencePiece (carregar com `spm.SentencePieceProcessor.load`)    |
| `tokenizer.vocab` | Lista de vocabulário em texto simples (uma peça por linha, com pontuação) |
| `model_card.json` | Metadados de proveniência do treinamento (SHA-256, linhas de treino etc.) |
