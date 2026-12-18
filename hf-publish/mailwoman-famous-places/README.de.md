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

# Mailwoman Famous Places Evaluationsdatensatz (v0)

Ein eingefrorener mehrsprachiger Evaluations-Benchmark mit 760 Zeilen zu Hauptstädten souveräner Staaten, weltbekannten Wahrzeichen und Naturmerkmalen (Nationalparks, Wasserfälle, Canyons und Geysire), jeweils in bis zu drei Schreibweisen: rein Englisch (`en`), Englisch mit Landesnamen (`en-country`) sowie lokale Schrift oder Sprache (`local`).

Dieser Datensatz ist der Parquet-Export von `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` aus [sister-software/mailwoman](https://github.com/sister-software/mailwoman).

- **Auf diesem Datensatz evaluierte Modelle**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0` erreicht 668 von 760 innerhalb der Toleranz, 87.9%)
- **Browser-Demo**: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **Lizenz**: `CC0-1.0`

## Schema

| Spalte             | Typ                 | Beschreibung                                                                                                                 |
| ------------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `input`            | `string`            | Roh-Suchzeichenfolge, die an den Parser oder Geocoder übergeben wird                                                         |
| `expected_tag`     | `string`            | Primäres Komponenten-Tag (`locality` für Hauptstädte, `venue` für Wahrzeichen und Naturmerkmale)                             |
| `expected_primary` | `string`            | Erwarteter Wert der primären Komponente                                                                                      |
| `expected_country` | `string` (nullable) | Erwartete `country`-Komponente, wenn `form == "en-country"`                                                                  |
| `components_json`  | `string`            | Kanonisches JSON-Objekt der erwarteten Komponenten (`{"locality": ...}` oder `{"venue": ...}`)                               |
| `qid`              | `string`            | Wikidata-Entitätskennung (zum Beispiel `Q64`, `Q243`)                                                                        |
| `kind`             | `string`            | Auswahlgruppe (`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`)                                      |
| `form`             | `string`            | Oberflächenform (`en`, `en-country`, `local`)                                                                                |
| `country`          | `string` (nullable) | ISO 3166-1 alpha-2 Ländercode                                                                                                |
| `lat`              | `float64`           | Wikidata-`P625`-Breitengrad (WGS84)                                                                                          |
| `lon`              | `float64`           | Wikidata-`P625`-Längengrad (WGS84)                                                                                           |
| `tolerance_m`      | `int64`             | Distanztoleranz für die Evaluation in Metern (5,000 m für Wahrzeichen, 15,000 m für Hauptstädte, 50,000 m für Naturmerkmale) |

## Herkunft und Rechte

Jede Entität, jedes mehrsprachige Label (`rdfs:label`), jeder Ländercode (`P297`) und jede Koordinate (`P625`) wurde über den [Wikidata Query Service](https://query.wikidata.org/) abgefragt. Wikidata stellt seine strukturierten Daten unter **CC0 1.0 Universal** gemeinfrei zur Verfügung. Die gebräuchlichen englischen Ländernamen für die Oberflächenform `en-country` stammen aus Mailwomans ISO 3166-1-Ländernamentabelle. In diesen Datensatz fließen weder OpenStreetMap-, GeoNames- noch proprietäre Adressdaten ein.

## Verwendung

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
