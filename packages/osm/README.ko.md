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

# @mailwoman/osm

Geofabrik `.osm.pbf` 추출본으로부터 국가별 OpenStreetMap 건물 지붕 수준 주소 지점 데이터베이스를 로컬에서 빌드하고 조회합니다. 이 패키지는 코드만 포함하며 OpenStreetMap 데이터 바이트를 전혀 배포하지 않습니다.

## 설치

```sh
npm install mailwoman @mailwoman/osm
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다. `.osm.pbf` 추출본에서 데이터베이스를 빌드하려면 `PATH`에 GDAL(`ogr2ogr`)도 설치되어 있어야 합니다.

## 빠른 시작

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI를 통해 국가별 로컬 데이터베이스를 빌드하고 활성화합니다.

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

로컬에서 빌드한 추출본을 `OSMRegionDatabaseProvider`로 프로그래밍 방식에서 엽니다.

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## 기능

- **주소 지점 우선 추출:** 정확한 `addr:housenumber` 노드 좌표와 건물 폴리곤 중심점을 기록하며, 흩어진 지점들로부터 건물 번호 범위를 합성하지 않습니다.
- **제한된 LRU 핸들 캐시:** `OSMRegionDatabaseProvider`는 파일당 8 MiB SQLite 페이지 캐시(`cacheSizeKiB`)와 함께 최대 16개의 열린 국가 핸들(`maxOpenFiles`)을 캐시하고, 축출된 핸들을 동기적으로 해제합니다.
- **로캘 맞춤 도로명 정규화:** `AU`, `CA`, `DE`, `FR`, `GB`, `ID`, `NL`, `NZ`, `PK`, `PL`, `VN`에 대한 로캘 인식 도로명 폴딩을 지원합니다(`streetLocaleForOSMCountry`, `supportedOSMCountries`).
- **국경 윤곽 클리핑:** 지역 Geofabrik 추출본을 ADM0 경계에 맞춰 잘라내어 인접 국가의 국경 마을이 해당 국가 데이터베이스에 섞이지 않도록 합니다.
- **라이선스 정책 검사:** `OSMRegionDatabaseProvider.create`에 `admit` 콜백을 전달하거나 `MAILWOMAN_DATA_POLICY=no-share-alike`를 설정하여 시작 시 동일조건변경허락 데이터베이스를 거부할 수 있습니다.

## OpenStreetMap ODbL 경계 및 출처 표기

OpenStreetMap 데이터는 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/)(ODbL) 하에 공개됩니다.

- **코드 전용 npm 패키지:** 이 패키지에는 OpenStreetMap 추출본, 데이터베이스 또는 픽스처가 포함되어 있지 않습니다. ODbL 제2.3(a)조에 따라 데이터베이스를 빌드하거나 읽는 데 사용되는 소프트웨어는 Mailwoman의 코드 라이선스를 유지합니다.
- **로컬 파생 데이터베이스:** 빌드된 각 데이터베이스는 사용자가 다운로드한 Geofabrik 추출본으로부터 사용자의 머신에서 생성되는 OpenStreetMap 파생 데이터베이스(Derivative Database)입니다. Mailwoman은 사전 빌드된 OpenStreetMap 데이터베이스를 배포하지 않으며, Mailwoman의 핵심 지명사전에는 OpenStreetMap 데이터가 포함되지 않습니다.
- **출처 표기 및 동일조건변경허락 의무:** 빌드된 OpenStreetMap 데이터베이스나 이를 기반으로 하는 공개 지오코딩 서비스를 공개적으로 사용할 때는 [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) 링크와 함께 `© OpenStreetMap contributors`를 표기하고 ODbL 제4.4조 및 제4.6조를 준수해야 합니다. 빌드된 모든 데이터베이스는 `ODbL-1.0`, 소스 URL 및 SHA-256 다이제스트를 `layer_manifest`에 기록합니다. 자세한 내용은 [OpenStreetMap 출처 표기 가이드](https://mailwoman.post/resources/osm/attribution)를 참고하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 통해 AGPL 소스 코드 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
