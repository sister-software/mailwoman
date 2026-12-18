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

# @mailwoman/neural-weights-de-de

[Mailwoman](https://mailwoman.post)용 독일어(`de-DE`) 데이터 전용 가중치 오버레이입니다. `mailwoman.baseWeights`를 통해 `@mailwoman/neural-weights-en-us`의 `model.onnx`와 `tokenizer.model`을 공유하면서 독일 우편번호 앵커, `Ortsteil` 및 `Gemeinde` 지명 유형 쌍, 자동 완성 데이터를 제공하여 독일 주소 파싱을 지원합니다.

## 설치

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## 사용법

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## 패키지 구성

- **독일 우편번호 앵커:** 5자리 독일 우편번호용 `postcode-de.bin`.
- **독일 지명 유형 쌍 인덱스:** 하위 지역 중의성 해소를 위해 Who's On First의 `Ortsteil` 및 `Gemeinde` 쌍을 제공하는 `pair-index-de.bin`.
- **자동 완성 및 도로 형태론:** `fst-de-de.bin` 및 `fst-street-morphology.bin`.
- **공유 근거 사전:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json`, `street-type-lexicon-v4.json`.
- **메타데이터 및 출처 정보:** `model-card.json`, `PROVENANCE.json`, `LICENSE.md`.

## 출처 표시

이 가중치 오버레이는 `@mailwoman/neural-weights-en-us` 모델 그래프를 통해 디코딩합니다. 해당 그래프는 OpenStreetMap에서 파생된 주소 행으로 학습되었습니다.

> © OpenStreetMap contributors. 데이터는 Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)에 따라 라이선스가 부여됩니다. 자세한 내용은 https://www.openstreetmap.org/copyright 를 참조하세요.

독일 지명 유형 쌍 인덱스(`pair-index-de.bin`)는 Who's On First (https://whosonfirst.org/docs/licenses/)의 지명 데이터를 사용합니다. 이 패키지의 `LICENSE.md`와 `PROVENANCE.json`에 전체 출처 표시가 수록되어 있으며, https://mailwoman.post/resources/osm/attribution 에서 Mailwoman의 ODbL 준수 성명을 확인할 수 있습니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 이용하면 AGPL 소스 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
