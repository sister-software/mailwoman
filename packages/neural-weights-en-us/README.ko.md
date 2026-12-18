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

# @mailwoman/neural-weights-en-us

[Mailwoman](https://mailwoman.post)용 신경망 주소 파서 기본 가중치 패키지입니다. 이 데이터 전용 패키지에는 공유 다중 로캘 ONNX 모델, SentencePiece 토크나이저, 미국 우편번호 및 지명 유형 쌍 아티팩트, 그리고 미국 영어(`en-US`) 및 라틴 문자 로캘용 근거 어휘 사전이 포함되어 있습니다. `@mailwoman/neural`이 런타임에 자동으로 로드합니다.

## 설치

`mailwoman`은 기본적으로 `@mailwoman/neural-weights-en-us`를 설치합니다. 프로젝트에 Mailwoman을 추가할 때 두 패키지를 함께 직접 설치하세요:

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## 사용법

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## 패키지 구성

- **기본 모델 및 토크나이저:** `model.onnx`(양자화된 ONNX 시퀀스 라벨러)와 `tokenizer.model`(SentencePiece unigram 어휘 사전)으로, 모든 라틴 문자 로캘 가중치 오버레이가 공유합니다.
- **추론 전이 및 보정:** `crf-transitions.json`, `semi-crf-transitions.json`, `grammar-families.json`, `calibration.json`, `calibration-per-locale.json`.
- **미국 검색 및 자동 완성 아티팩트:** `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin`, `fst-en-us.bin`, `fst-street-morphology.bin`.
- **공유 근거 어휘 사전:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, `street-type-lexicon-v4.json`.
- **메타데이터 및 출처 정보:** `model-card.json`, `PROVENANCE.json`, `LICENSE.md`.

## 출처 표기

이 모델은 OpenStreetMap에서 파생된 주소 행과 공공 정부 데이터 및 개방형 지명 사전 소스를 함께 사용하여 학습되었습니다:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md`에는 학습기에 입력된 모든 소스와 필수 출처 표기가 나열되어 있으며, `PROVENANCE.json`에는 실제 학습 소스와 각 행 수가 기록되어 있습니다. OpenStreetMap 학습 추출 데이터는 ODbL 1.0 라이선스로 https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract 에 별도로 공개되어 있습니다. Mailwoman의 ODbL 준수 성명은 https://mailwoman.post/resources/osm/attribution 에서 확인할 수 있습니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
