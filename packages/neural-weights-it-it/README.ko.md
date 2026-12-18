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

# @mailwoman/neural-weights-it-it

[Mailwoman](https://mailwoman.post)용 이탈리아어(`it-IT`) 데이터 전용 가중치 오버레이입니다. `mailwoman.baseWeights`를 통해 `@mailwoman/neural-weights-en-us`의 `model.onnx`와 `tokenizer.model`을 공유하면서 이탈리아 우편번호 앵커, 지명 유형 쌍, 자동 완성 데이터를 제공하여 이탈리아 주소 파싱을 지원합니다.

## 설치

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-it-it
```

## 사용법

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "it-IT" })
const { tree } = await parser.parse("Via del Corso 18, 00186 Roma")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Via del Corso 18, 00186 Roma" --locale it-IT
```

## 패키지 구성

- **이탈리아 우편번호 앵커:** 5자리 이탈리아 우편번호용 `postcode-it.bin`.
- **이탈리아 지명 유형 쌍 인덱스:** 하위 지역 중의성 해소용 `pair-index-it.bin`.
- **자동 완성 및 도로 형태소:** `fst-it-it.bin` 및 `fst-street-morphology.bin`.
- **공유 근거 어휘집:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, `street-type-lexicon-v4.json`.
- **메타데이터 및 출처 정보:** `model-card.json`, `PROVENANCE.json`, `LICENSE.md`.

## 출처 표시

이 가중치 오버레이는 `@mailwoman/neural-weights-en-us` 모델 그래프를 통해 디코딩합니다. 해당 그래프는 OpenStreetMap에서 파생된 주소 행으로 학습되었습니다:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

이 패키지의 `LICENSE.md`와 `PROVENANCE.json`에는 기본 모델의 필수 출처 표시가 반복 기재되어 있으며, https://mailwoman.post/resources/osm/attribution 에서 Mailwoman의 ODbL 준수 성명을 확인할 수 있습니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 상용 라이선스를 이용하면 AGPL 소스 코드 공유 의무가 면제됩니다. 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
