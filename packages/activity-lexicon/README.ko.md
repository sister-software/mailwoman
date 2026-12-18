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

# @mailwoman/activity-lexicon

`"pick up a prescription"` 같은 일상적인 검색 구문을 로케일 범위와 검증 가능한 출처 정보가 포함된 `obtain_medication` 같은 안정적인 활동 개념으로 매핑합니다. 모든 항목은 출처 레코드에 대해 감사를 거쳐 배포되므로 여러 지역에서도 인식 결과가 일관되게 유지됩니다.

## 설치

```sh
npm install @mailwoman/activity-lexicon
```

## 빠른 시작

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## 포함된 API

- `readActivityLexicon()`은 번들된 어휘집을 로드하고 감사하며, 확인 가능한 증명이 없는 항목은 거부합니다.
- `normalizeActivityPhrase(phrase)`는 일관된 조회를 위해 NFKC 정규화, 공백 축소, 소문자 변환을 적용합니다.
- `resolveActivityPhraseLocale(entry, locale)`는 항목의 로케일 제한을 BCP 47 태그와 일치시킵니다.
- `auditActivityLexicon(lexicon)`은 사용자 지정 또는 확장 어휘집 파일을 런타임에 로드하기 전에 검증합니다.

이 패키지는 구문 인식만 다룹니다. 각 국가에서 어떤 시설 유형이 어떤 활동을 제공하는지는 [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model)에, 장소 명사는 [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy)에 정의되어 있습니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
