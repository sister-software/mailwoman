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

# @mailwoman/neural-weights-cjk

하나의 모델로 일본어, 한국어, 중국어 번체(대만), 중국어 간체 문자를 다루는 [Mailwoman](https://mailwoman.post)용 기본 문자 단위 신경망 주소 파서 가중치입니다. 이 데이터 전용 패키지는 SentencePiece 토크나이저 없이 직접적인 Unicode 문자 어휘를 사용하며 `@mailwoman/neural-weights-ja-jp` 및 `@mailwoman/neural-weights-zh-cn`의 기본 가중치 패키지로 사용됩니다.

## 설치

기본 전역 `@mailwoman/neural-weights-en-us` byte-stem 모델은 `onnxruntime-node` 없이도 내장 Rust 런타임에서 CJK 문자를 이미 네이티브로 처리합니다. 독립형 CJK 문자 그래프를 명시적으로 대상으로 지정하는 경우에만 이 레거시 문자 단위 가중치 패키지와 선택적 peer 의존성 `onnxruntime-node`를 함께 설치하세요.

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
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

- **문자 단위 ONNX 모델:** `model.onnx`, 외부 채널 입력 없이 일본어, 한국어, 중국어 파싱에 공통 사용됩니다.
- **문자 어휘:** `char-vocab.json`, SentencePiece 토크나이저 없이 Unicode 코드 포인트를 직접 매핑합니다.
- **메타데이터 및 출처 정보:** `model-card.json`, `PROVENANCE.json`, `LICENSE.md`.

## 출처 표시

이 모델의 학습 데이터에는 공개 주소 및 행정구역 레지스트리가 포함되어 있습니다.

- **일본:** 주소 데이터 © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), Who's On First (https://whosonfirst.org/docs/licenses/)의 행정구역 명칭, National Tax Agency Corporate Number Publication Site(国税庁 法人番号公表サイト)의 법인번호 데이터.
- **대한민국:** 행정안전부(Ministry of the Interior and Safety)의 도로명주소 데이터(도로명주소, 주소DB) 및 지방행정인허가데이터, 공공누리 제1유형(Korea Open Government License Type 1) 라이선스 적용.
- **대만:** OpenAddresses에서 수집된 주소 데이터 © Overture Maps Foundation contributors, Open Government Data License, Taiwan, v1.0(政府資料開放授權條款－第1版) 적용: New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government, Kinmen County Civil Affairs Office. 기업 등록 데이터는 Ministry of Economic Affairs, Administration for Commerce Development(經濟部商業發展署)에서 제공되었습니다.

전체 출처 세부 정보는 이 패키지의 `LICENSE.md` 및 `PROVENANCE.json`을 참조하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 이용하면 AGPL 소스 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
