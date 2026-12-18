---
license: odbl
tags:
  - gazetteer
  - overture-maps
  - openstreetmap
  - mailwoman
pretty_name: Mailwoman candidate gazetteer, Overture Divisions part
---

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

# Mailwoman 후보 지명사전: Overture Divisions 파트

이 데이터셋은 Mailwoman 후보 지명사전(`candidate.db`)의 Overture Divisions 파트로, [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 제4.6절의 요구에 따라 단독으로 제공됩니다.

© OpenStreetMap contributors, Overture Maps Foundation. Overture의 [저작자 표시 페이지](https://docs.overturemaps.org/attribution/)는 Divisions 테마에 대해 `License for theme: ODbL`로 명시하고 있습니다.

## `candidate.db`와의 관계

`candidate.db`는 ODbL 1.0 제4.5(a)절에 따른 집합 데이터베이스(Collective Database)입니다. 이 파트는 그 안에 포함된 하나의 독립된 데이터베이스입니다. 나머지 행들은 Who's On First, GeoNames, 우편번호 데이터베이스에서 유래하며 각자의 라이선스 조건을 유지합니다. 게시된 각 지명사전의 `layer_manifest.attribution`은 이 파트와 이 제공 페이지의 주소를 명시합니다.

이 파트 외부의 어떤 행도 이 파트에 의존하지 않으므로 독립성이 유지됩니다. 지명사전 빌드는 각 Overture division을 별도의 행으로 기록하며, 어떤 Who's On First 레코드에도 이름, Wikidata ID 또는 인구 정보를 추가하지 않습니다. division이 Who's On First 지명과 일치할 때 빌드는 해당 쌍을 `overture_wof_match`에 기록합니다. division의 상위 항목은 Who's On First ID일 수 있으며 division 행은 그 참조를 저장합니다. 후보 빌드는 다른 division 행을 수정하기 위한 경우에만 division 행을 읽습니다.

## 구성 내용

지명사전 버전당 하나의 봉인된 SQLite 데이터베이스 `candidate-overture-divisions-<version>.db`가 제공되며, 후보 데이터베이스의 테이블 정의를 그대로 따릅니다.

| 테이블               | 포함된 행                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `candidate`          | `spr_id`가 8000000000000에서 8999999999999 사이인 모든 이름 행                                                                                 |
| `candidate_ancestor` | 해당 지명들의 클로저(closure) 행. 행의 상위 항목은 Who's On First ID와 이름일 수 있으며, 이 경우 상위 ID는 컬렉션 내 다른 레코드를 참조합니다. |
| `candidate_interval` | 해당 지명들의 구간 레이블                                                                                                                      |
| `overture_wof_match` | 각 division이 매칭된 Who's On First 레코드와 그 근거(`country`, `wikidata`, `geonames` 또는 `name`)                                            |
| `country_codes`      | `candidate.country_id`가 디코딩되는 국가 코드                                                                                                  |
| `placetype_codes`    | `candidate.placetype_id`가 디코딩되는 지명 유형                                                                                                |
| `layer_manifest`     | 이 파트의 라이선스, 출처 표시, 원본 후보 MD5, Overture 릴리스 및 행 수                                                                         |

## 게시된 파일

| 파일                                          | 지명사전 버전 | Overture 릴리스 | 고유 지명 수 |                          크기 | SHA-256                                                            |
| --------------------------------------------- | ------------- | --------------- | -----------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d` | `2026-11-18.0`  |    1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

`candidate-overture-divisions-2026-12-01d.db`의 행 수(원본 `candidate-global-2026-12-01d.db`, MD5 `8e7e51980aaf1509395f3924af2cf054`): `candidate` 1,538,961, `candidate_ancestor` 5,813,064, `candidate_interval` 714,765, `overture_wof_match` 819,782, `country_codes` 255, `placetype_codes` 12. 파일 다이제스트와 테이블 행 수는 `MANIFEST.json`에도 동일하게 기록됩니다.

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` 명령은 빌드된 후보 데이터베이스에서 이 파일을 생성합니다.

## 라이선스

이 데이터셋의 데이터는 Open Database License 1.0 라이선스를 따릅니다. 이 데이터 및 이로부터 파생된 모든 데이터베이스에 이 라이선스를 유지하고 `© OpenStreetMap contributors, Overture Maps Foundation`을 표시하십시오.
