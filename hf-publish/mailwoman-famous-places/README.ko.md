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
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-1d40bc?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman Famous Places 평가 세트 (v0)

주권국 수도, 세계 명소, 자연 지형(국립공원, 폭포, 협곡, 간헐천)으로 구성된 760행 규모의 동결된 다국어 평가 벤치마크입니다. 각 항목은 최대 세 가지 표층 형태, 즉 단독 영어(`en`), 국가명이 포함된 영어(`en-country`), 현지 문자 또는 언어(`local`)로 작성되어 있습니다.

이 데이터셋은 [sister-software/mailwoman](https://github.com/sister-software/mailwoman)의 `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl`을 Parquet으로 내보낸 버전입니다.

- **이 세트에서 평가된 모델**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0`은 760개 중 668개가 허용 오차 이내, 87.9%)
- **브라우저 데모**: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **라이선스**: `CC0-1.0`

## 스키마

| 열                 | 타입                | 설명                                                                               |
| ------------------ | ------------------- | ---------------------------------------------------------------------------------- |
| `input`            | `string`            | 파서 또는 지오코더에 전달되는 원시 쿼리 문자열                                     |
| `expected_tag`     | `string`            | 주요 구성 요소 태그(수도는 `locality`, 명소와 자연 지형은 `venue`)                 |
| `expected_primary` | `string`            | 주요 구성 요소의 예상 값                                                           |
| `expected_country` | `string` (nullable) | `form == "en-country"`일 때 예상되는 `country` 구성 요소                           |
| `components_json`  | `string`            | 예상 구성 요소의 정규 JSON 객체(`{"locality": ...}` 또는 `{"venue": ...}`)         |
| `qid`              | `string`            | Wikidata 엔티티 식별자(예: `Q64`, `Q243`)                                          |
| `kind`             | `string`            | 선택 그룹(`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`) |
| `form`             | `string`            | 표층 형태(`en`, `en-country`, `local`)                                             |
| `country`          | `string` (nullable) | ISO 3166-1 alpha-2 국가 코드                                                       |
| `lat`              | `float64`           | Wikidata `P625` 위도(WGS84)                                                        |
| `lon`              | `float64`           | Wikidata `P625` 경도(WGS84)                                                        |
| `tolerance_m`      | `int64`             | 미터 단위의 평가 거리 허용 오차(명소 5,000 m, 수도 15,000 m, 자연 지형 50,000 m)   |

## 출처 및 권리

모든 엔티티, 다국어 레이블(`rdfs:label`), 국가 코드(`P297`), 좌표(`P625`)는 [Wikidata Query Service](https://query.wikidata.org/)에서 조회했습니다. Wikidata는 구조화된 데이터를 **CC0 1.0 Universal**에 따라 퍼블릭 도메인으로 제공합니다. `en-country` 표층 형태에 쓰인 일반 영어 국가명은 Mailwoman의 ISO 3166-1 국가 표층 테이블에서 가져왔습니다. OpenStreetMap, GeoNames 또는 독점 주소 데이터는 이 데이터셋에 포함되지 않습니다.

## 사용법

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
