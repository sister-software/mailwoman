<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/osm

從 Geofabrik `.osm.pbf` 擷取檔於本機依國家建置並查詢 OpenStreetMap 建物屋頂級地址點資料庫。此套件僅包含程式碼，不夾帶任何 OpenStreetMap 資料位元組。

## 安裝

```sh
npm install mailwoman @mailwoman/osm
```

需要 Node.js `^24.22.3 || >=26.13.1`。從 `.osm.pbf` 擷取檔建置資料庫還需要在您的 `PATH` 中安裝 GDAL（`ogr2ogr`）。

## 快速開始

透過 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 建置並啟用本機各國資料庫：

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

以程式碼透過 `OSMRegionDatabaseProvider` 開啟本機建置的擷取資料庫：

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## 核心功能

- **地址點優先擷取：** 寫入精確的 `addr:housenumber` 節點座標與建物多邊形質心，絕不從分散點位合成門牌號碼區間。
- **有界 LRU 控制代碼快取：** `OSMRegionDatabaseProvider` 最多快取 16 個開啟的國家控制代碼（`maxOpenFiles`），每個檔案配置 8 MiB 的 SQLite 分頁快取（`cacheSizeKiB`），並同步釋放遭汰換的控制代碼。
- **符合地區語系的街道正規化：** 支援 `AU`、`CA`、`DE`、`FR`、`GB`、`ID`、`NL`、`NZ`、`PK`、`PL` 與 `VN` 的地區感知街道名稱摺疊（`streetLocaleForOSMCountry`、`supportedOSMCountries`）。
- **國界輪廓裁切：** 依 ADM0 邊界裁切區域性 Geofabrik 擷取檔，避免鄰國邊境城鎮滲入特定國家的資料庫。
- **授權原則檢查：** 向 `OSMRegionDatabaseProvider.create` 傳入 `admit` 回呼函式，或設定 `MAILWOMAN_DATA_POLICY=no-share-alike`，以便在啟動時拒絕採用相同方式分享條款的資料庫。

## OpenStreetMap ODbL 界線與署名

OpenStreetMap 資料依 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/)（ODbL）發布。

- **純程式碼 npm 套件：** 此套件不包含任何 OpenStreetMap 擷取檔、資料庫或測試資料。依 ODbL 第 2.3(a) 條，用於建置或讀取資料庫的軟體仍受 Mailwoman 程式碼授權條款規範。
- **本機衍生資料庫：** 每個建置完成的資料庫皆為您在個人電腦上依據自行下載的 Geofabrik 擷取檔建立的 OpenStreetMap 衍生資料庫。Mailwoman 不發布預先建置的 OpenStreetMap 資料庫，且 Mailwoman 的核心地名錄不包含任何 OpenStreetMap 資料。
- **署名與相同方式分享義務：** 當您公開使用已建置的 OpenStreetMap 資料庫或以其為基礎的公開地理編碼服務時，請標示 `© OpenStreetMap contributors` 並連結至 [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright)，同時履行 ODbL 第 4.4 條與第 4.6 條義務。每個建置完成的資料庫皆於 `layer_manifest` 中記錄 `ODbL-1.0`、來源 URL 與 SHA-256 雜湊摘要。完整說明請參閱 [OpenStreetMap 署名指南](https://mailwoman.post/resources/osm/attribution)。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
