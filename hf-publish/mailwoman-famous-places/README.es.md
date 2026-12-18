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

# Conjunto de evaluación Mailwoman Famous Places (v0)

Un conjunto de referencia multilingüe congelado de 760 filas con capitales soberanas, monumentos mundiales y accidentes naturales (parques nacionales, cascadas, cañones y géiseres), cada uno escrito en hasta tres formas superficiales: inglés simple (`en`), inglés con nombre del país (`en-country`) y escritura o idioma local (`local`).

Este conjunto de datos es la exportación en Parquet de `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` procedente de [sister-software/mailwoman](https://github.com/sister-software/mailwoman).

- **Modelos evaluados en este conjunto**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0` obtiene 668 de 760 dentro de la tolerancia, 87.9%)
- **Demo en navegador**: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **Licencia**: `CC0-1.0`

## Esquema

| Columna            | Tipo                | Descripción                                                                                                                            |
| ------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `input`            | `string`            | Cadena de consulta sin procesar pasada al analizador o geocodificador                                                                  |
| `expected_tag`     | `string`            | Etiqueta de componente principal (`locality` para capitales, `venue` para monumentos y accidentes naturales)                           |
| `expected_primary` | `string`            | Valor esperado del componente principal                                                                                                |
| `expected_country` | `string` (nullable) | Componente `country` esperado cuando `form == "en-country"`                                                                            |
| `components_json`  | `string`            | Objeto JSON canónico de componentes esperados (`{"locality": ...}` o `{"venue": ...}`)                                                 |
| `qid`              | `string`            | Identificador de entidad de Wikidata (por ejemplo, `Q64`, `Q243`)                                                                      |
| `kind`             | `string`            | Grupo de selección (`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`)                                           |
| `form`             | `string`            | Forma superficial (`en`, `en-country`, `local`)                                                                                        |
| `country`          | `string` (nullable) | Código de país ISO 3166-1 alpha-2                                                                                                      |
| `lat`              | `float64`           | Latitud `P625` de Wikidata (WGS84)                                                                                                     |
| `lon`              | `float64`           | Longitud `P625` de Wikidata (WGS84)                                                                                                    |
| `tolerance_m`      | `int64`             | Tolerancia de distancia de evaluación en metros (5,000 m para monumentos, 15,000 m para capitales, 50,000 m para accidentes naturales) |

## Procedencia y derechos

Cada entidad, etiqueta multilingüe (`rdfs:label`), código de país (`P297`) y coordenada (`P625`) se consultó en el [Wikidata Query Service](https://query.wikidata.org/). Wikidata dedica sus datos estructurados al dominio público bajo **CC0 1.0 Universal**. Los nombres comunes de países en inglés para la forma superficial `en-country` provienen de la tabla superficial de países ISO 3166-1 de Mailwoman. En este conjunto de datos no entran datos de OpenStreetMap, GeoNames ni datos propietarios de direcciones.

## Uso

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
