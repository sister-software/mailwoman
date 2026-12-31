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

# @mailwoman/neural-weights-ja-jp

[Mailwoman](https://mailwoman.post)용 일본어(`ja-JP`) 데이터 전용 가중치 오버레이입니다. `mailwoman.baseWeights`를 통해 `@mailwoman/neural-weights-cjk`의 문자 단위 ONNX 모델(`model.onnx`)과 문자 어휘(`char-vocab.json`, SentencePiece 토크나이저 없음)를 공유하면서 일본어 자동 완성 데이터를 추가합니다.

## 설치

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
```

## 사용법

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## 패키지 구성

- **일본어 자동 완성 인덱스:** 빠른 일본 지명 접두사 조회를 위한 `fst-ja-jp.bin`.
- **메타데이터 및 출처 정보:** `model-card.json`, `PROVENANCE.json`, `LICENSE.md`.

## 출처 표시

이 가중치 오버레이는 `@mailwoman/neural-weights-cjk` 문자 단위 모델 그래프를 통해 디코딩합니다. 일본어 학습 데이터는 Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), Who's On First (https://whosonfirst.org/docs/licenses/), 그리고 National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト)의 출처를 표기합니다. 전체 출처 표기는 `LICENSE.md`, `PROVENANCE.json`, `@mailwoman/neural-weights-cjk`를 참조하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 상용 라이선스를 이용하면 AGPL 소스 코드 공유 의무가 면제됩니다. 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
