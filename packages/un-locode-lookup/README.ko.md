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

# @mailwoman/un-locode-lookup

`node:sqlite`를 사용하여 지명과 좌표를 UN/LOCODE 무역·운송 위치 식별자(`US NYC`, `NL RTM`)로 오프라인에서 해석합니다. 발음 구별 기호가 정규화된 국가 및 지명 또는 가장 가까운 좌표로 매칭하며, [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations)에 바로 연결됩니다.

## 설치

```sh
npm install @mailwoman/un-locode-lookup
```

## 빠른 시작

UNECE UN/LOCODE CSV 코드 목록에서 SQLite 데이터베이스를 생성한 뒤 CLI 또는 Node에서 조회합니다:

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

이름 매칭은 대소문자를 구분하지 않으며 발음 구별 기호를 정규화합니다. `makeUNLocodeAnnotator()`는 국가와 지명이 있을 때 `byName()`을 먼저 시도하고, 실패하면 `maxKm`(기본값 25 km) 내에서 `nearest()`로 대체합니다.

## 데이터 출처 및 이용 약관

코드 목록은 [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory) 발행물에서 유래합니다. 이 패키지에는 UN/LOCODE 데이터셋 사본이 포함되어 있지 않습니다. 빌드한 데이터베이스를 재배포하거나 상업적으로 사용하기 전에 UNECE의 발행 약관을 검토하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
