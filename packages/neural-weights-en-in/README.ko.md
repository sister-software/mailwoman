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

# @mailwoman/neural-weights-en-in

[Mailwoman](https://mailwoman.post)용 인도 영어(`en-IN`) 데이터 전용 가중치 오버레이입니다. `mailwoman.baseWeights`를 통해 `@mailwoman/neural-weights-en-us`의 `model.onnx`와 `tokenizer.model`을 공유하면서 구역-도시 지명 유형 쌍(`Bangalore`와 `Bengaluru` 같은 과거 및 개칭된 영어 도시명 포함)을 제공하여 인도 주소 파싱을 지원합니다.

## 설치

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-in
```

## 사용법

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-IN" })
const { tree } = await parser.parse("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038" --locale en-IN
```

## 패키지 구성

- **인도 지명 유형 쌍 인덱스:** 하위 지역이 상위 도시와 분리되어 해석되도록 Who's On First의 현행 구역-도시 쌍과 영어 도시 개칭 변형을 색인하는 `pair-index-in.bin`.
- **도로 형태론:** 도로 유형 분석용 `fst-street-morphology.bin`.
- **공유 근거 사전:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, `street-type-lexicon-v4.json`.
- **메타데이터 및 출처 정보:** `model-card.json`, `PROVENANCE.json`, `LICENSE.md`.

## 출처 표시

이 가중치 오버레이는 `@mailwoman/neural-weights-en-us` 모델 그래프를 통해 디코딩합니다. 해당 그래프는 OpenStreetMap에서 파생된 주소 행으로 학습되었습니다:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

인도 지명 유형 쌍 인덱스(`pair-index-in.bin`)는 Who's On First의 지명 데이터(https://whosonfirst.org/docs/licenses/)를 사용합니다. 이 패키지의 `LICENSE.md`와 `PROVENANCE.json`에 전체 데이터 출처가 나열되어 있으며, Mailwoman의 ODbL 준수 성명은 https://mailwoman.post/resources/osm/attribution 에 설명되어 있습니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
