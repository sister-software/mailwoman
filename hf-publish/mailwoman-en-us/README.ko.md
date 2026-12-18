---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - es
  - it
  - pt
  - nl
  - pl
  - ru
  - ar
  - hi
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
  - webassembly
  - mailwoman
  - byte-cnn
  - crf
  - geocoding
datasets:
  - sister-software/mailwoman-osm-training-extract
metrics:
  - accuracy
  - f1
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

# Mailwoman — 신경망 주소 파서 (v12.6.0)

Mailwoman은 Node.js에서는 `onnxruntime-node`를 통해, 브라우저와 Cloudflare Workers에서는 Mailwoman의 Rust `wasm32-simd128` 커널(`neural-infer-simd.wasm`)을 통해 실행되는 보정된 검색 증강 우편 주소 파서입니다. 릴리스 `v12.6.0`(`v9.4.0-bytestem-global-v094-s42`, 시드 42, 스텝 80,000)은 라틴 문자, 키릴 문자, 아랍 문자, 인도계 문자 및 7개 전체 CJK 말뭉치(일본, 대한민국, 대만, 중국)에 걸쳐 학습된 통합 글로벌 멀티스케일 byte-CNN 스템 모델입니다. `v0.9.3-compact`를 확장하여 재구축된 남아시아 대장 추출물(`rendered-pk-register` 및 `rendered-bd-register`), 신규 `rendered-vn-register`, 그리고 35개국의 `fragment-street-locality`를 추가하면서도 2차원 노선 지정자 채널(`route.rca1`), CC0 QRank 소프트 타깃 결과 지도 학습, `street-type-lexicon-v4.json`, 그리고 `de-de`, `es-es`, `it-it`용 우편번호 앵커 바이너리를 유지합니다. npm에는 `@mailwoman/neural-weights-en-us@12.6.0`(Mailwoman 로케일 오버레이 전반에서 공유되는 기본 글로벌 가중치 그래프)으로 배포됩니다.

- **실시간 브라우저 데모(파싱 전용)**: https://huggingface.co/spaces/sister-software/mailwoman
- **전체 지오코더 및 지도**: https://earth.mailwoman.post
- **문서**: https://mailwoman.post/docs
- **소스 코드**: https://github.com/sister-software/mailwoman
- **npm 패키지**: [`mailwoman`](https://www.npmjs.com/package/mailwoman), [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **라이선스**: `AGPL-3.0-only OR LicenseRef-Commercial`([라이선스](#라이선스) 섹션 및 [`LICENSE`](./LICENSE) 참조)

## 사용법

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

```js
import { AddressParser } from "mailwoman"

const parser = await AddressParser.create()
const result = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(result.components)
```

### 브라우저(Rust `wasm32-simd128` 커널, Hugging Face에서 직접 로드)

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.mwn1`,
	modelCardURL: `${base}/model-card.json`,
	postcodeBinaryURLs: [`${base}/postcode-us.bin`],
	postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
	pairIndexURLs: [`${base}/pair-index-us.bin`],
	country: "US",
})

const tree = await classifier.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
await release()
```

로더는 `model.onnx` 옆의 `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v4.json`, `locality-surface-lexicon-v7.json` 파일을 함께 읽습니다.

## 모델 세부 정보

| 항목         | 값                                                                                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 릴리스 버전  | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                  |
| 아키텍처     | 멀티스케일 byte-CNN 스템(윈도우 32, 최대 길이 128) + 8계층 RoPE/RelPos 인코더(`h=512`, `8H`, `ffn=1536`) + 2계층 10패밀리 SMEAR LoRA+FiLM 조건화 + 2차원 노선 지정자 채널(`route.rca1`)                             |
| 출력 헤드    | 49태그 통합 BIO 헤드, 결합 선형 체인 CRF(`crf-transitions.json`, 기본 Viterbi 디코더), 세미-마르코프 스팬 헤드(`semi-crf-transitions.json`, 옵트인), 58체계 주소 시스템 헤드, CC0 QRank 지도 학습 6클래스 결과 헤드 |
| 토크나이저   | 불필요(UTF-8 코드 단위 윈도우 상의 `encoder: "byte-stem"`)                                                                                                                                                          |
| 양자화       | ONNX int8 동적 양자화, opset 17                                                                                                                                                                                     |
| Int8 크기    | 22,989,408 바이트 (21.9 MiB)                                                                                                                                                                                        |
| FP32 크기    | 90,623,521 바이트 (86.4 MiB)                                                                                                                                                                                        |
| Int8 MD5     | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                  |
| Int8 SHA-256 | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                  |
| 학습 말뭉치  | `v0.9.4-compact`(203개 소스에서 66,612,660행, 에포크 0에서 194개 소스 및 247개 승인 국가 추출), 배치 512로 80,000스텝, 코사인 스케줄, 처음부터 학습                                                                 |
| 출처 이력    | 실행 `mwrun_88596073f409adcce86edc52`, 출처 `mwprov_f8578f98f7556153f456a6ee`(상위 fp32 `mwprov_570fabbfa37f2bfec8148f63`), 권한 부여 `mtg_88553b5da439d4f8dc6c584a`                                                |

## 레이블 세트

모델은 49개의 BIO 레이블(`O` 및 24개 구성 요소에 대한 `B-`/`I-`)을 출력합니다.

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## 평가

아래의 모든 측정값은 배포된 `12.6.0`(int8)을 기존 공개 버전 `12.2.0`(int8 byte-stem)과 비교 평가한 결과입니다.

### 릴리스 요구 사항 v24 확인 세트(검증된 미노출 행 20,464건)

- Lean 4 `mw-verify-verdict` 인증서 검증 완료(`outcome: pass`, 17개 중 17개 검사 통과, 0개 실패, 알려진 중복 10행 제외)
- 9개 목표 국가 균등 가중 정확 파싱률(검증된 미노출 행 8,623건): **98.07%**(12.2.0의 98.07% 대비 −0.00 pp, 95% Bonferroni CI [−0.39, +0.39], `pass`)
- 지오코딩 결과(검증된 미노출 행 8,623건): **85.95%**(12.2.0의 86.06% 대비 −0.11 pp, 95% Bonferroni CI [−0.42, +0.19], `pass`)
- 검증된 미노출 확인 행 전체 20,464건 기준 전체 정확 파싱률: **99.19%**(20,299 / 20,464 대 12.2.0의 99.22% / 20,304, 개선 19건 및 회귀 24건)

| 검사 / 국가             | 12.2.0 → 12.6.0 | 행 수 |
| ----------------------- | --------------: | ----: |
| 미국 (`country-US`)     |   96.5% → 96.5% | 1,000 |
| 이탈리아 (`country-IT`) |   98.5% → 98.6% | 1,000 |
| 인도 (`country-IN`)     |   92.4% → 93.2% |   632 |
| 스페인 (`country-ES`)   |   95.6% → 94.7% | 1,000 |
| 프랑스 (`country-FR`)   |   99.9% → 99.9% | 1,000 |
| 독일 (`country-DE`)     |   99.9% → 99.9% | 1,000 |
| GB / AU                 | 100.0% → 100.0% | 2,000 |
| 뉴질랜드 (`country-NZ`) |   99.8% → 99.8% |   991 |
| PO Box / CEDEX          | 99.90% → 99.90% | 4,000 |
| Venue + Unit            | 99.60% → 99.49% | 1,762 |
| Country Token           | 99.96% → 99.94% | 5,079 |
| Postal Unit             | 99.90% → 100.0% |   956 |

### 승격 배터리(`v9.0.0-base`) 및 보조 배터리

- 하한 통과: **18 / 18**(`fr.postcode` **99.9%** 대 98.8% 하한, `us.micro` **90.0%**, `us.postcode` **98.1%**, `us.locality` **91.0%**, `us.region` **93.4%**, `us.street` **79.4%**)
- 변형된 비정형 주소 벤치마크(`arena.perturb`, 403행): **88.0%**
- 프랑스어 단독 도로명 유지율(`fr.bare_street_intact`): **100.0%**
- 유명 장소 벤치마크([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760쿼리): **743 / 760**(97.76%, `Eldgjá` 및 `Астана` +2 개선, 0 회귀)
- 쌍대 회귀 건틀릿(`1,341`건): **1,117 / 1,341**(집계 `1,023 / 1,085` 및 추적 `94`, `12.2.0`의 `1,111 / 1,341` 대비 순 **+6**)
- 쌍대 Option 2 목표 패널(`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`): `<= 100 m` **53.06% → 55.06%**(`+70 / −31`), `<= 1 km` **74.16% → 77.17%**(`+98 / −39`; `PK` Tier A1 `+5.50 pp`, `S8_street_no_hn` `+4.29 pp`), `<= 5 km` **82.38% → 84.32%**

## 알려진 제한 사항

- **12.2.0 대비 보고된 v24 확인 세트 하락 항목(모두 등록된 임계값 이내)**: `country-ES` 정확 파싱은 95.60%에서 94.70%로 이동(`es-navarra`가 96.88%에서 94.06%로 하락하며 9건 회귀 및 0건 개선이 주도; `ES` 지오코딩은 92.60%에서 92.70%로 상승), 힌트 없는 `IN` 지오코딩은 80.54%에서 79.11%로 이동(632행 기준 −1.42 pp, 반면 힌트 있는 `IN` 정확 파싱은 92.41%에서 93.20%로 상승), `venue_unit`은 99.60%에서 99.49%로 이동(1,762행 기준 3건 개선 / 5건 회귀), `country_token`은 99.96%에서 99.94%로 이동(5,079행 기준 0건 개선 / 1건 회귀).
- **단독 도로명 및 도시-지역 동형어**: `Unter den Linden` 또는 `Zurich, Switzerland`와 같은 짧고 문맥이 없는 문자열은 `street`/`locality`/`region` 레이블이 뒤바뀔 수 있습니다.
- **중국어, 일본어, 한국어 주소**: `12.6.0`은 `@mailwoman/neural-weights-cjk` 없이 통합 `byte-stem` 그래프에서 기본 JP, KR, TW, CN 주소를 직접 파싱합니다.

## 파일

| 파일                                                             | 용도                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Int8 동적 양자화 byte-stem ONNX 분류기                                                |
| `model-card.json`                                                | 기계 판독 가능 카드(`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | Viterbi 디코딩용 선형 체인 CRF 전이 행렬                                              |
| `semi-crf-transitions.json`                                      | 옵트인 스팬 디코딩용 세미-마르코프 CRF 전이 행렬                                      |
| `grammar-families.json`                                          | SMEAR LoRA+FiLM 조건화용 문법 패밀리 테이블                                           |
| `anchor-lexicon-v1.json`                                         | 지명사전 앵커 소프트 피드 어휘집                                                      |
| `country-surface-lexicon-v1.json`                                | 국가 표층형 소프트 피드 어휘집                                                        |
| `street-type-lexicon-v4.json`                                    | 도로 유형 근거 어휘집                                                                 |
| `locality-surface-lexicon-v7.json`                               | 지역 표층형 근거 어휘집                                                               |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | 미국 검색 소프트 피드 바이너리                                                        |
| `LICENSE`                                                        | 전체 이중 라이선스 고지 및 학습 데이터 저작자 표시                                    |
| `PROVENANCE.json`                                                | 아티팩트 다이제스트, 저작자 표시 항목 및 기록된 공백                                  |

## 학습 데이터 및 ODbL 1.0 제공

학습 말뭉치 `v0.9.4-compact`는 공개 국가 주소 대장, OpenAddresses 하위 집합, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line(미국 퍼블릭 도메인), Who's On First, Overture Maps, 일본/한국/대만 공공 주소 및 사업자 대장(`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), 중국 조직 단위 패턴(`coarse-placer-cn-units`), 재구축된 남아시아 및 동남아시아 대장 추출물(`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), 35개국의 `fragment-street-locality`, 그리고 OpenStreetMap 추출물을 결합합니다. 소스별 전체 저작자 표시는 [`LICENSE`](./LICENSE) 및 [`PROVENANCE.json`](./PROVENANCE.json)에 기재되어 있습니다.

- **OpenStreetMap 저작자 표시**: © OpenStreetMap contributors, [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/)에 따라 라이선스가 부여됩니다.
- **ODbL 1.0 section 4.6(a) 제공**: OpenStreetMap에서 파생된 학습 추출물은 기계 판독 가능한 Parquet 형식으로 [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract)에 게시되어 있습니다.

## 라이선스

이 모델은 **`AGPL-3.0-only OR LicenseRef-Commercial`** 이중 라이선스로 제공됩니다. Hugging Face YAML 메타데이터는 단일 기본 라이선스 식별자(`license: agpl-3.0`)만 허용하며, Nirrius LLC (d/b/a Sister Software)가 부여하는 상업용 라이선스 옵션은 [`LICENSE`](./LICENSE)에 명시된 대로 적용됩니다.

- 오픈소스 약관: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 상업용 약관: https://mailwoman.post/license/terms/commercial-2027-01

제3자 학습 데이터 저작자 표시 및 ODbL 의무는 양쪽 라이선스 경로 모두에서 각 해당 라이선스의 적용을 받습니다.

## 인용

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.6.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
