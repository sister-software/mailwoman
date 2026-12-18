---
license: cc0-1.0
language:
  - en
  - fr
  - es
  - de
  - it
  - pt
  - ru
  - ja
  - zh
  - ar
task_categories:
  - token-classification
  - text-classification
tags:
  - address-parsing
  - geocoding
  - evaluation
  - benchmark
  - wikidata
  - mailwoman
pretty_name: Mailwoman Famous Places Evaluation Set (v0)
size_categories:
  - n<1K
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

# Set di valutazione Mailwoman Famous Places (v0)

Un benchmark di valutazione multilingue congelato di 760 righe comprendente capitali sovrane, monumenti mondiali ed elementi naturali (parchi nazionali, cascate, canyon e geyser), ciascuno scritto in fino a tre forme superficiali: solo inglese (`en`), inglese con il nome del paese (`en-country`) e scrittura o lingua locale (`local`).

Questo dataset è l'esportazione in Parquet di `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` da [sister-software/mailwoman](https://github.com/sister-software/mailwoman).

- **Modelli valutati su questo set**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0` ottiene 668 su 760 entro la tolleranza, 87.9%)
- **Demo nel browser**: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **Licenza**: `CC0-1.0`

## Schema

| Colonna            | Tipo                | Descrizione                                                                                                                            |
| ------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `input`            | `string`            | Stringa di query grezza passata al parser o al geocodificatore                                                                         |
| `expected_tag`     | `string`            | Tag del componente primario (`locality` per le capitali, `venue` per i monumenti e gli elementi naturali)                              |
| `expected_primary` | `string`            | Valore atteso del componente primario                                                                                                  |
| `expected_country` | `string` (nullable) | Componente `country` atteso quando `form == "en-country"`                                                                              |
| `components_json`  | `string`            | Oggetto JSON canonico dei componenti attesi (`{"locality": ...}` o `{"venue": ...}`)                                                   |
| `qid`              | `string`            | Identificatore di entità Wikidata (ad esempio `Q64`, `Q243`)                                                                           |
| `kind`             | `string`            | Gruppo di selezione (`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`)                                          |
| `form`             | `string`            | Forma superficiale (`en`, `en-country`, `local`)                                                                                       |
| `country`          | `string` (nullable) | Codice paese ISO 3166-1 alpha-2                                                                                                        |
| `lat`              | `float64`           | Latitudine Wikidata `P625` (WGS84)                                                                                                     |
| `lon`              | `float64`           | Longitudine Wikidata `P625` (WGS84)                                                                                                    |
| `tolerance_m`      | `int64`             | Tolleranza di distanza di valutazione in metri (5,000 m per i monumenti, 15,000 m per le capitali, 50,000 m per gli elementi naturali) |

## Provenienza e diritti

Ogni entità, etichetta multilingue (`rdfs:label`), codice paese (`P297`) e coordinata (`P625`) è stata interrogata tramite il [Wikidata Query Service](https://query.wikidata.org/). Wikidata dedica i propri dati strutturati al pubblico dominio con licenza **CC0 1.0 Universal**. I nomi comuni in inglese dei paesi per la forma superficiale `en-country` provengono dalla tabella delle forme superficiali dei paesi ISO 3166-1 di Mailwoman. Nessun dato di OpenStreetMap, GeoNames o di indirizzi proprietari entra in questo dataset.

## Utilizzo

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
