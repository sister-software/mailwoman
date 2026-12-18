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

# @mailwoman/locale-hint

주소 쿼리를 위한 빠르고 사전이 필요 없는 로케일 감지 패키지입니다. 지명 사전을 로드하지 않고 문자 체계 구성, 우편번호 형식, 호출자 설정으로부터 순위가 매겨진 `LocaleHint`를 도출합니다.

## 설치

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## 빠른 시작

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## 우선순위 동작 방식

`detectLocale(shape, opts?)`는 동기적으로 실행되며 선택된 `locale`, `confidence`, 순위가 매겨진 `alternatives`, 감지된 `script` 비율, `source`가 담긴 `LocaleHint`를 반환합니다:

1. **명시적 호출자 힌트 (`opts.hint`):** 항상 `source: "caller"`와 신뢰도 `1`로 우선 적용되며, 입력 구조를 바탕으로 `alternatives`도 계속 채웁니다.
2. **환경 로케일 (`opts.environmentLocale`):** 명시적 힌트가 전달되지 않았을 때 `source: "environment"`로 우선 적용됩니다.
3. **구조적 감지:** 비라틴 문자 체계(`scoreByScript`)와 특징적인 우편번호 형태(`scoreByPostcode`)를 점수화합니다.
4. **머신 폴백 (`opts.machinePreferences`):** 문자 체계나 우편번호 근거가 일치하지 않을 때만 적용됩니다.

## 내보내기

- `detectLocale(shape, opts?)` — `LocaleHint`를 반환하는 기본 동기 감지기
- `scoreByScript(shape)` — 문자 체계 기반 로케일 후보 점수화 함수
- `scoreByPostcode(shape)` — 우편번호 형식 기반 로케일 후보 점수화 함수
- `scoreFallback(shape)` — 기본 폴백 후보 점수화 함수

## 관련 패키지

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape`가 `QueryShape` 입력을 생성합니다
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 정규화된 입력과 `QueryShape`로 쿼리 종류를 분류합니다
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `LocaleHint` 타입 및 파이프라인 코디네이터
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
