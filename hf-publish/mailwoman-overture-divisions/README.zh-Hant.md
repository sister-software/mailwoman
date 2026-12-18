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
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman 候選地名錄：Overture Divisions 部分

本資料集是 Mailwoman 候選地名錄（`candidate.db`）中的 Overture Divisions 部分，依 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 第 4.6 節之要求單獨提供。

© OpenStreetMap contributors, Overture Maps Foundation。Overture 的[歸屬頁面](https://docs.overturemaps.org/attribution/)為其 Divisions 主題標明 `License for theme: ODbL`。

## 與 `candidate.db` 的關係

`candidate.db` 屬於 ODbL 1.0 第 4.5(a) 節所稱之集合資料庫（Collective Database）。本部分為其中的獨立資料庫。其餘資料列來自 Who's On First、GeoNames 以及郵遞區號資料庫，各自維持其原有條款。每個已發布地名錄的 `layer_manifest.attribution` 均記載本部分與本提供頁面之位址。

本部分維持獨立，因為外部沒有任何資料列相依於它。地名錄建置程序將每個 Overture 行政區劃寫入獨立資料列，不會為任何 Who's On First 紀錄新增名稱、Wikidata ID 或人口數。當某行政區劃對應到 Who's On First 地點時，建置程序會將該配對寫入 `overture_wof_match`。行政區劃的父層可為 Who's On First ID，該行政區劃資料列會儲存此參照。候選庫建置程序僅在修改另一筆行政區劃資料列時才會讀取某筆行政區劃資料列。

## 內容

每個地名錄版本對應一個封裝完成的 SQLite 資料庫 `candidate-overture-divisions-<version>.db`，使用與候選庫相同的資料表定義：

| 資料表               | 所含資料列                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| `candidate`          | 所有 `spr_id` 介於 8000000000000 至 8999999999999 之間的名稱列                                          |
| `candidate_ancestor` | 這些地點的祖先閉包列。資料列的父層可為 Who's On First ID 與名稱，因此該父層 ID 指向集合中的另一筆紀錄。 |
| `candidate_interval` | 這些地點的區間標籤                                                                                      |
| `overture_wof_match` | 每個行政區劃所對應的 Who's On First 紀錄及其比對依據（`country`、`wikidata`、`geonames` 或 `name`）     |
| `country_codes`      | `candidate.country_id` 解碼對應的國家代碼                                                               |
| `placetype_codes`    | `candidate.placetype_id` 解碼對應的地點類型                                                             |
| `layer_manifest`     | 本部分的授權條款、歸屬資訊、來源候選庫 MD5、Overture 發行版本與資料列數                                 |

## 已發布檔案

| 檔案                                          | 地名錄版本    | Overture 發行版本 | 相異地點數 |                          大小 | SHA-256                                                            |
| --------------------------------------------- | ------------- | ----------------- | ---------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d` | `2026-11-18.0`    |  1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

`candidate-overture-divisions-2026-12-01d.db` 的資料列數統計（來源 `candidate-global-2026-12-01d.db`，MD5 `8e7e51980aaf1509395f3924af2cf054`）：`candidate` 1,538,961、`candidate_ancestor` 5,813,064、`candidate_interval` 714,765、`overture_wof_match` 819,782、`country_codes` 255、`placetype_codes` 12。檔案雜湊摘要與資料表筆數均鏡像記載於 `MANIFEST.json`。

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` 可從已建置的候選庫產生此檔案。

## 授權條款

本資料集中的資料依 Open Database License 1.0 授權。請於資料本身及任何衍生資料庫中保留此授權條款，並標註 `© OpenStreetMap contributors, Overture Maps Foundation`。
