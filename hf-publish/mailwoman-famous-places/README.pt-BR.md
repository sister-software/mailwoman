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
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Conjunto de avaliação Mailwoman Famous Places (v0)

Um benchmark multilíngue congelado de 760 linhas com capitais soberanas, marcos mundiais e formações naturais (parques nacionais, cachoeiras, cânions e gêiseres), cada um escrito em até três formas superficiais: inglês simples (`en`), inglês com nome do país (`en-country`) e escrita ou idioma local (`local`).

Este conjunto de dados é a exportação em Parquet de `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` de [sister-software/mailwoman](https://github.com/sister-software/mailwoman).

- **Modelos avaliados neste conjunto**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0` acerta 668 de 760 dentro da tolerância, 87.9%)
- **Demonstração no navegador**: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **Licença**: `CC0-1.0`

## Esquema

| Coluna             | Tipo                | Descrição                                                                                                                      |
| ------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `input`            | `string`            | String de consulta bruta passada ao analisador ou geocodificador                                                               |
| `expected_tag`     | `string`            | Tag de componente principal (`locality` para capitais, `venue` para marcos e formações naturais)                               |
| `expected_primary` | `string`            | Valor esperado do componente principal                                                                                         |
| `expected_country` | `string` (nullable) | Componente `country` esperado quando `form == "en-country"`                                                                    |
| `components_json`  | `string`            | Objeto JSON canônico dos componentes esperados (`{"locality": ...}` ou `{"venue": ...}`)                                       |
| `qid`              | `string`            | Identificador de entidade do Wikidata (por exemplo `Q64`, `Q243`)                                                              |
| `kind`             | `string`            | Grupo de seleção (`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`)                                     |
| `form`             | `string`            | Forma superficial (`en`, `en-country`, `local`)                                                                                |
| `country`          | `string` (nullable) | Código de país ISO 3166-1 alpha-2                                                                                              |
| `lat`              | `float64`           | Latitude `P625` do Wikidata (WGS84)                                                                                            |
| `lon`              | `float64`           | Longitude `P625` do Wikidata (WGS84)                                                                                           |
| `tolerance_m`      | `int64`             | Tolerância de distância da avaliação em metros (5,000 m para marcos, 15,000 m para capitais, 50,000 m para formações naturais) |

## Proveniência e direitos

Cada entidade, rótulo multilíngue (`rdfs:label`), código de país (`P297`) e coordenada (`P625`) foi consultado no [Wikidata Query Service](https://query.wikidata.org/). O Wikidata dedica seus dados estruturados ao domínio público sob **CC0 1.0 Universal**. Os nomes comuns de países em inglês para a forma superficial `en-country` vêm da tabela de formas superficiais de países ISO 3166-1 do Mailwoman. Nenhum dado do OpenStreetMap, do GeoNames ou de endereços proprietários entra neste conjunto de dados.

## Uso

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
