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

# @mailwoman/address-id

정규화되고 지오코딩된 모든 주소를 `GROUP BY`나 `JOIN ON`에 바로 사용할 수 있는 안정적인 콘텐츠 기반 기본 키로 변환합니다. 중앙 레지스트리, 시퀀스 생성기, 퍼지 매칭 단계 없이도 같은 장소에 대한 두 레코드가 동일한 키를 생성합니다.

## 설치

```sh
npm install @mailwoman/address-id
```

## 빠른 시작

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## 키 형식

키는 `<cc>[-<region>].<H3-cell>.<hash>` 형태를 따릅니다(`country`가 생략된 경우 `<state>.<H3-cell>.<hash>`):

- **범위 접두사** — 선택적 행정구역을 포함하는 ISO 3166-1 alpha-2 국가 코드(`fr`, `us-tx`, `jp-13`)로, 범위 스캔에 맞게 정렬됩니다.
- **H3 셀** — 지오코더 간 미세한 좌표 편차를 흡수하는 해상도 9 육각형(변 길이 약 174m).
- **콘텐츠 해시** — [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize)로 정규화된 주소의 64비트 SHA-256 접두사로, 대소문자와 구두점 차이가 있어도 동일하게 해시됩니다.

오탈자가 있거나 일부만 있는 레코드 간 퍼지 매칭도 필요하다면 `createPostalAddressID`를 [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match)와 함께 사용하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial`로 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
