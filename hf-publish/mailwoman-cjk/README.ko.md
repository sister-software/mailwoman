---
license: agpl-3.0
language:
  - ja
  - ko
  - zh
library_name: onnxruntime
pipeline_tag: token-classification
tags:
  - address-parsing
  - ner
  - token-classification
  - sequence-tagging
  - onnx
  - mailwoman
  - japanese
  - korean
  - chinese
  - geocoding
metrics:
  - accuracy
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

# Mailwoman — 신경망 주소 파서 (CJK: 일본어, 한국어, 중국어)

Mailwoman 모델군에서 문자 기반 경로를 담당하는 모델입니다. 단일 ONNX 그래프(`v0.0.3`, `v8-cjk-regs` 스텝 8,000), 고정된 4,451자 어휘집, 일본·한국·대만·중국 주소를 위한 49개 레이블 BIO 헤드로 구성됩니다. npm에서는 `@mailwoman/neural-weights-cjk`로 배포되며(`mailwoman@12.0.0`과 동기화), Node.js에서 `@mailwoman/neural`(`onnxruntime-node`) 아래에서 실행됩니다. 라틴 문자, 키릴 문자, 아랍 문자, 인도계 문자 및 CJK를 단일 모델로 브라우저에서 추론하려면 통합 글로벌 바이트 스템 모델(`sister-software/mailwoman-en-us` `model.mwn1`)과 `WebNeuralWASMRunner`를 사용하세요.

- **라이브 브라우저 데모(파싱 전용)**: https://huggingface.co/spaces/sister-software/mailwoman
- **전체 지오코더 및 지도**: https://earth.mailwoman.post
- **문서**: https://mailwoman.post/docs
- **소스 코드**: https://github.com/sister-software/mailwoman
- **라틴 및 글로벌 동반 모델**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **라이선스**: `AGPL-3.0-only OR LicenseRef-Commercial` ([`LICENSE`](./LICENSE) 참조)

## 사용법

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-cjk
```

```js
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "ja-JP" })
await classifier.parseJSON("東京都千代田区丸の内1丁目9-1")
// { prefecture: "東京都", municipality: "千代田区", district: "丸の内", block: "1丁目", house_number: "9-1" }
```

SentencePiece 토크나이저는 사용하지 않습니다. 인코더는 `char-vocab.json` 위에서 ±3자 컨텍스트 윈도우와 함께 유니코드 코드 포인트당 하나의 단위를 생성합니다. 그래프 입력은 `char_ids`(`int64`, `batch × sequence × 7`)와 `attention_mask`(`int64`, `batch × sequence`)이며, 출력은 `logits`(`batch × sequence × 49`)입니다.

## 모델 세부 정보

| 항목         | 값                                                                 |
| ------------ | ------------------------------------------------------------------ |
| 카드 버전    | `0.0.3` (`v8-cjk-regs`, seed 42, 스텝 8,000, npm `12.0.0`에 포함)  |
| 아키텍처     | Transformer 인코더 (`h=384`, 4L, 6H, `ffn=1536`), 64-d 문자 임베딩 |
| 파라미터 수  | 7,551,857                                                          |
| 어휘집       | 4,451자 (`<pad>` 0, `<unk>` 1, 코드 포인트 순)                     |
| 최대 단위 수 | 96                                                                 |
| 출력 레이블  | 49 (`O` 1개 + 24 BIO 태그 × 2), 레이블 세트 `stage3-cjk`           |
| 정밀도       | fp32 (31,201,690바이트 / 29.8 MiB)                                 |
| 모델 MD5     | `a876d99a1ce90faf1b3be5ab17ada97b`                                 |
| 어휘집 MD5   | `0fa613bcf93677f129e08f993bdf02c2`                                 |
| ONNX opset   | 18                                                                 |

이 레이블 세트는 라틴 `stage3` 태그에 일본 주소 계층(`prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`)과 중국 조직 계층(`locality_unit`)을 확장합니다.

## 학습 및 평가

처음부터 학습(`v8-cjk-regs`, seed 42, 8,000스텝, batch 256, bf16, cosine)했으며, 학습 데이터는 Overture Maps 주소를 5가지 표기(우편 형식, 아라비아 숫자 chōme, 축약 결합 번호, 지정자 형식, 시구정촌 가나 읽기)로 렌더링한 일본 데이터 2,000,000행, 국가 도로명주소 DB(주소DB)에서 7가지 표기(공식 표기, 건물명 포함, 동 생략, 우편번호 선행, 축약 광역명, 공백 없음, 지번 형식)로 생성한 한국 데이터 2,000,000행, Overture Maps 주소를 5가지 표기(공식 표기, 村里 생략, 공백 포함, 縣市 생략, 층 단위 포함)로 생성한 대만 데이터 2,000,000행, 학습 전에 각 대장과 정렬한 3개 정부 대장(한국 인허가, 대만 기업, 일본 법인번호)의 유형화된 사업장 주소 1,666,000행, 그리고 중국 조직 단위 126행으로 구성됩니다. 한국과 대만 주소는 기존 BIO 태그를 재사용합니다. 시/도와 縣市는 `region`, 시군구와 鄉鎮市區는 `subregion`, 읍면동/리와 村里는 `dependent_locality`, 도로나 거리명은 `street`, 건물번호나 번지는 `house_number`, 층이나 보조번호는 `unit`에 매핑됩니다.

| 평가 보드                                                                                   |                          결과 |
| ------------------------------------------------------------------------------------------- | ----------------------------: |
| 일본 보드 (20,000행, 제외된 82개 지자체): 15 km 이내 원어 표기 수용률                       |                        0.9954 |
| 일본 태그별 스팬 정확 일치: prefecture / municipality / district / house_number             | 1.000 / 0.997 / 0.989 / 0.990 |
| 한국 보드 (20,000행, 제외된 26개 시군구): region / subregion / dependent_locality 정확 일치 |         1.000 / 0.998 / 0.998 |
| 한국 보드: street / house_number / postcode 정확 일치                                       |         0.999 / 1.000 / 1.000 |
| 대만 보드 (20,000행, 제외된 28개 鄉鎮市區): region / subregion / street / house_number      | 1.000 / 1.000 / 0.999 / 0.999 |
| 일본 법인번호 대장 보드 (3,193개 유형화 행): district / building_name / house_number        |         0.983 / 0.988 / 0.984 |
| 한국 인허가 대장 보드 (3,522개 유형화 행): dependent_locality / house_number / venue        |         0.999 / 0.999 / 0.973 |
| 중국 보드 (14행): `locality_unit` 스팬 정확 일치                                            |                         13/14 |

중국어 하위 집합은 데이터 공급이 제한된 오버레이(총 126개 레이블 행)입니다. 이 수치는 일반 벤치마크 주장이 아니라 관측 결과로 보고됩니다. 평가 기록은 저장소의 `docs/records/evals/`에 보관되어 있습니다.

## 파일

| 파일              | 용도                                             |
| ----------------- | ------------------------------------------------ |
| `model.onnx`      | `char_ids`와 `attention_mask` 뒤의 분류기 그래프 |
| `char-vocab.json` | 고정된 4,451자 어휘집                            |
| `model-card.json` | 런타임이 읽는 기계 판독 가능 카드                |
| `LICENSE`         | 이중 라이선스 전문 고지                          |
| `PROVENANCE.json` | 산출물 다이제스트 및 기록된 학습 출처 정보       |

## 출처 표시

Japanese address data © Overture Maps Foundation contributors (Addresses theme, under upstream register terms); administrative names from Who's On First. Japanese corporate-number register from 国税庁 法人番号公表サイト (National Tax Agency, Corporate Number Publication Site); the three published fields are free for anyone to use under the site's 利用規約.

Korean road-name address data (주소DB) from 행정안전부 (Ministry of the Interior and Safety), 도로명주소 (juso.go.kr), under 공공누리 제1유형 (KOGL Type 1). That license requires attribution and permits commercial use, derivatives, and redistribution. Korean permit registry from 행정안전부, 지방행정인허가데이터 (localdata.go.kr), 이용허락범위 제한 없음.

Taiwanese address data © Overture Maps Foundation contributors (Addresses theme, Overture release 2026-06-17.0), from OpenAddresses under the 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0). That license requires this attribution:

- New Taipei City Government Civil Affairs Bureau
- Taichung City Government Civil Affairs Bureau
- Kaohsiung City Government Civil Affairs Bureau
- Taipei City Government Civil Affairs Bureau
- Taoyuan City Government Civil Affairs Bureau
- Tainan City Government Civil Affairs Bureau
- Changhua County Government Civil Affairs Office
- Pingtung County Government
- Yunlin County Government
- Hsinchu County Civil Affairs Office
- Miaoli Civil Affairs Office
- Hsinchu City Civil Affairs Office
- Keelung City Government Civil Affairs Bureau
- Penghu County Government
- Kinmen County Civil Affairs Office

Taiwanese company register from 經濟部商業發展署 (Ministry of Economic Affairs, Administration for Commerce Development) under the same license.

## 라이선스

이 모델은 **`AGPL-3.0-only OR LicenseRef-Commercial`** 이중 라이선스로 제공됩니다. Hugging Face YAML 메타데이터는 단일 기본 라이선스 식별자(`license: agpl-3.0`)만 허용하며, Nirrius LLC (d/b/a Sister Software)가 부여하는 상용 라이선스 옵션은 [`LICENSE`](./LICENSE)에 명시된 대로 적용됩니다.

- 오픈소스 약관: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 상용 약관: https://mailwoman.post/license/terms/commercial-2027-01
