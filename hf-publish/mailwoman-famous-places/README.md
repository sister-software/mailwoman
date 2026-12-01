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

# Mailwoman Famous Places Evaluation Set (v0)

A frozen 760-row multilingual evaluation benchmark of sovereign capitals, world landmarks, and natural features (national parks, waterfalls, canyons, and geysers), each written in up to three surface forms: bare English (`en`), English with country name (`en-country`), and local script or language (`local`).

This dataset is the Parquet export of `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` from [sister-software/mailwoman](https://github.com/sister-software/mailwoman).

- **Models evaluated on this set**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0` scores 668 of 760 within tolerance, 87.9%)
- **Browser demo**: [`sister-software/mailwoman-demo`](https://huggingface.co/spaces/sister-software/mailwoman-demo)
- **License**: `CC0-1.0`

## Schema

| Column             | Type                | Description                                                                                                           |
| ------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `input`            | `string`            | Raw query string passed to the parser or geocoder                                                                     |
| `expected_tag`     | `string`            | Primary component tag (`locality` for capitals, `venue` for landmarks and natural features)                           |
| `expected_primary` | `string`            | Expected value of the primary component                                                                               |
| `expected_country` | `string` (nullable) | Expected `country` component when `form == "en-country"`                                                              |
| `components_json`  | `string`            | Canonical JSON object of expected components (`{"locality": ...}` or `{"venue": ...}`)                                |
| `qid`              | `string`            | Wikidata entity identifier (for example `Q64`, `Q243`)                                                                |
| `kind`             | `string`            | Selection group (`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`)                             |
| `form`             | `string`            | Surface form (`en`, `en-country`, `local`)                                                                            |
| `country`          | `string` (nullable) | ISO 3166-1 alpha-2 country code                                                                                       |
| `lat`              | `float64`           | Wikidata `P625` latitude (WGS84)                                                                                      |
| `lon`              | `float64`           | Wikidata `P625` longitude (WGS84)                                                                                     |
| `tolerance_m`      | `int64`             | Evaluation distance tolerance in meters (5,000 m for landmarks, 15,000 m for capitals, 50,000 m for natural features) |

## Provenance and Rights

Every entity, multilingual label (`rdfs:label`), country code (`P297`), and coordinate (`P625`) was queried from the [Wikidata Query Service](https://query.wikidata.org/), whose structured data is dedicated to the public domain under **CC0 1.0 Universal**. Common English country names for the `en-country` surface form come from Mailwoman's ISO 3166-1 country surface table. No OpenStreetMap, GeoNames, or proprietary address data enters this dataset.

## Usage

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
