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

# @mailwoman/corpus

우편 주소 파서 학습을 위한 문자 정렬 BIO 시퀀스 라벨링 데이터셋을 구축합니다. 이 패키지는 국가별 주소 어댑터, 합성 스트레스 생성기, 라이선스 정책 검사 및 글로벌 주소 소스 레지스터를 하나의 파이프라인으로 통합합니다.

## 설치

```sh
npm install @mailwoman/corpus
```

## 빠른 시작

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI로 데이터 수집과 합성 레시피를 실행합니다.

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## 지원 소스 패밀리

| 소스          | 역할                                                                              |
| ------------- | --------------------------------------------------------------------------------- |
| 국가 레지스터 | 프랑스 BAN, 호주 G-NAF, 한국 도로명주소(Juso) 등 공식 정부 주소 데이터셋.         |
| OpenAddresses | 수십 개 관할 구역의 개방형 정부 주소 지점 카탈로그.                               |
| US NAD        | 미국 국가 주소 데이터베이스(US National Address Database) 레코드.                 |
| libpostal     | 다국어 도로명, 지명 및 우편 구성 요소 사전.                                       |
| Overture Maps | 글로벌 주소 테마 추출 데이터.                                                     |
| 합성 레시피   | 경계 스트레스, 순서 변형 및 대소문자 변형 학습 행 생성.                           |
| OpenStreetMap | 동일조건변경허락(share-alike) 제외 정책에서 자동으로 제외되는 선택적 ODbL 추출본. |

## 주요 기능

- **문자 오프셋 BIO 정렬(`alignRow`):** 정규화된 복사본이 아닌 원본 주소 문자열에 구성 요소 범위를 정렬하며, 정렬에 실패한 행은 잡음이 섞인 라벨을 내보내는 대신 격리합니다.
- **소스 출처 및 역할:** 모든 행에 `SourceProvenance`(`source`, `source_id`, `corpus_version`, `license`)와 명시적 `AddressRole`(건물/소재지, 우편 수령지, 시설, 사업장/진료소 또는 등록 사무소)을 기록합니다.
- **라이선스 정책 적용:** 빌드 시점에 기록된 SPDX 라이선스 표현식을 평가하여 `--license-policy share-alike-free`가 행이 학습 분할에 들어가기 전에 동일조건변경허락 또는 모호한 라이선스를 차단하도록 합니다.
- **글로벌 주소 소스 레지스터(`@mailwoman/corpus/source-register`):** 250개 ISO 관할 구역과 수백 개의 후보 주소 소스를 추적하며 감사 가능한 `ingestEligibilityProblems()` 검사를 제공합니다.
- **공공 시설 데이터 수집:** `mailwoman gazetteer build structures`에 공식 시설 및 우체국 목록을 제공합니다.

## 관련 패키지

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)은 학습된 주소 파서 모델을 로드하고 실행합니다.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer)는 행정구역, 우편번호 및 POI 데이터베이스를 구축합니다.
- [`mailwoman`](https://www.npmjs.com/package/mailwoman)은 전체 CLI와 파싱 라이브러리를 제공합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 통해 AGPL 소스 코드 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
