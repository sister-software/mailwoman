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

# @mailwoman/license

서드파티 지리공간 데이터 라이선스가 허용하는 작업을 평가하고, SPDX 표현식 의무를 요약하며, Mailwoman 플랫폼 라이선스 토큰, 학습 권한 및 모델 출처 매니페스트를 다룹니다 — 유일한 런타임 의존성은 `zod`입니다.

## 설치

```sh
npm install @mailwoman/license
```

## 빠른 시작

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## 주요 모듈

자체 소스 레지스터와 라이선스 결정을 평가기에 전달합니다. 하위 경로는 데이터 권리 규칙과 제품 라이선싱을 분리합니다.

- **데이터 권리 및 SPDX** — `decision`, `operations`, `actions`, `tree`, `obligations`, `expression`, `record`, `policy`, `admission`, `reservation`, `refusals`, `mixed`, `quote`(로그와 문서에서 안전한 행 마스킹을 위한 `quoteRow()` 포함).
- **제품 라이선스 데이터** — `product/token`, `product/trust`, `product/entitlement`, `product/provenance`, `product/agreement`, `product/plans`, `product/expiry`, `product/dates`는 `mwl1` 플랫폼 키, `mwt1` 학습 권한, 신뢰 레지스터 및 `TRAINING.json` 출처 스키마를 정의합니다.

라이선스 요약은 기술적 보조 수단이며 법률 자문에 해당하지 않습니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
