<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-active.svg" alt="한국어"></a>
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
