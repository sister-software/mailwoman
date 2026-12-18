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

# @mailwoman/normalize

우편 주소를 위한 결정론적 텍스트 정규화 패키지입니다. 원본 문자열로 정확히 되돌아가는 `offsetMap`을 유지하면서 Unicode 형식, 문장부호, CJK 문자, 쉼표 띄어쓰기 및 공백을 정리합니다.

## 설치

```sh
npm install @mailwoman/normalize
```

## 빠른 시작

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

모든 변환은 `offsetMap`을 업데이트하므로 후속 토크나이저와 파서가 항상 호출자의 원본 텍스트 기준 구간을 보고할 수 있습니다.

## 변환 단계

`normalize(raw, opts?)`는 순수하고 결정론적인 패스를 순서대로 조합합니다.

| 패스                                | 기본값 | 동작                                                              |
| ----------------------------------- | ------ | ----------------------------------------------------------------- |
| Unicode NFC(`applyNFC`)             | 켜짐   | 정준 Unicode 조합(`skipNFC: true`로 비활성화)                     |
| CJK 정규화(`applyCjkNormalization`) | 켜짐   | 전각 ASCII 및 표의문자 공백을 변환하고 일본 우편 기호 `〒` 처리   |
| 문장부호(`applyPunctuation`)        | 켜짐   | 아포스트로피는 유지하면서 스마트 따옴표와 대시를 정규화           |
| 쉼표 띄어쓰기                       | 켜짐   | 텍스트에 바로 붙은 쉼표 뒤에 공백 삽입                            |
| 공백 정리(`collapseWhitespace`)     | 켜짐   | 반복된 공백, 탭, 줄바꿈 없는 공백을 하나로 합치고 양 끝 공백 제거 |
| 약어 확장(`expandAbbreviations`)    | 선택   | `expandAbbreviations: true`일 때 표준 도로명 및 방위 약어 확장    |
| 소문자 변환                         | 선택   | `caseFold: true`일 때 로캘을 고려한 소문자 변환 적용              |

개별 변환 함수(`applyNFC`, `applyCjkNormalization`, `applyPunctuation`, `collapseWhitespace`, `expandAbbreviations`)와 오프셋 유틸리티(`composeMaps`, `identityMap`)도 `@mailwoman/normalize`에서 직접 가져올 수 있습니다.

## 관련 패키지

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 구조적 쿼리 형태 및 우편번호 분석
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 단계별 런타임 파이프라인 코디네이터
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 통해 AGPL 소스 코드 공개 의무를 면제받을 수 있습니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
