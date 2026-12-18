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

# @mailwoman/ban

공식 Base Adresse Nationale (BAN) 등록부를 기반으로 프랑스 전역에 건물 단위 주소 지점 정밀도를 제공합니다. 이 패키지는 Mailwoman 지오코더용 SQLite 추출 리더와 공개 정부 CSV 덤프로부터 전국 데이터베이스를 구축하는 스트리밍 수집 SDK를 제공합니다.

## 설치

```sh
npm install @mailwoman/ban
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

시작 시 `BANRegionDatabaseProvider.create(dataRoot)`를 한 번 호출하면 프로바이더가 디스크의 추출 파일을 비동기적으로 탐색하고 지오코딩 중 `provider.for(country)`에 동기적으로 응답합니다.

## 적용 범위 및 기능

- **프랑스 전역 적용:** 약 2,600만 건의 공식 BAN 레코드를 통해 프랑스 본토(`FR`)와 5개 해외 데파르트망(`GP`, `MQ`, `GF`, `RE`, `YT`)을 지원합니다.
- **건물 및 도로 계층:** 정확한 건물 번호 조회를 위해 `address-points-fr.db`를 열고, 도로 단위 전용 조회를 위해 선택적으로 `street-centroids-fr.db`를 엽니다.
- **로케일 일치 도로 키:** 빌드와 쿼리 정규화가 일관되도록 `banExtractCountryFor`, `streetLocaleForBANCountry`, `supportedBANCountries`를 내보냅니다.
- **CSV 수집 SDK:** `@mailwoman/ban/sdk/*`는 외부 데이터베이스 도구 없이 세미콜론으로 구분된 `adresses-<dept>.csv` 및 `.csv.gz` 덤프를 한 줄씩 스트리밍 처리하며, `lieu-dit` 이름을 보존하고 출력 데이터베이스를 읽기 전용으로 봉인합니다.

## BAN 소스 파일 확보

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI로 최신 데파르트망별 CSV 덤프를 내려받으세요.

```sh
mailwoman corpus fetch ban
```

구축된 데이터베이스는 Mailwoman 지명 사전과 함께 `$MAILWOMAN_DATA_ROOT/db/ban/`에 저장되며, 해석 시 커뮤니티 OpenStreetMap 추출본보다 우선 적용됩니다.

## 데이터 출처 표기

이 npm 패키지는 코드만 포함하며 BAN 데이터 바이트는 포함하지 않습니다. BAN 데이터는 프랑스 정부(`adresse.data.gouv.fr`)가 **Licence Ouverte / Open Licence 2.0 (Etalab)**에 따라 공개하며, 동일조건변경허락(share-alike) 의무 없이 상업적·비상업적 재사용이 허용됩니다. BAN 데이터베이스에서 해석된 결과를 표시할 때 다음 출처를 표기하세요.

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공유 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
