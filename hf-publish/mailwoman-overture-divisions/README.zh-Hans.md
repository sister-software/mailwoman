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
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Mailwoman 候选地名录：Overture Divisions 部分

本数据集是 Mailwoman 候选地名录（`candidate.db`）中的 Overture Divisions 部分，依据 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 第 4.6 节的要求单独提供。

© OpenStreetMap contributors, Overture Maps Foundation。Overture 的[归属说明页](https://docs.overturemaps.org/attribution/)为其 Divisions 主题标明 `License for theme: ODbL`。

## 与 `candidate.db` 的关系

`candidate.db` 属于 ODbL 1.0 第 4.5(a) 节定义的集合数据库（Collective Database）。本部分是其中的一个独立数据库。其他行来自 Who's On First、GeoNames 以及邮政编码数据库，各自保留其原有条款。每个已发布地名录的 `layer_manifest.attribution` 均标明了本部分及本提供页面的地址。

本部分保持独立，因为其外部没有任何行依赖于它。地名录构建过程将每个 Overture 行政区划写入单独的行，不会向任何 Who's On First 记录添加名称、Wikidata ID 或人口信息。当某个行政区划与 Who's On First 地点匹配时，构建过程会将该配对记录在 `overture_wof_match` 中。行政区划的父级可以是 Who's On First ID，该行政区划行会存储该引用。候选库构建过程仅在修改另一条行政区划行时才会读取某条行政区划行。

## 内容

每个地名录版本对应一个封装好的 SQLite 数据库 `candidate-overture-divisions-<version>.db`，采用与候选库相同的表结构定义：

| 表名                 | 包含的行                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| `candidate`          | 所有 `spr_id` 介于 8000000000000 至 8999999999999 之间的名称行                                          |
| `candidate_ancestor` | 这些地点的祖先闭包行。某行的父级可以是 Who's On First ID 及名称，因此该父级 ID 指向集合中的另一条记录。 |
| `candidate_interval` | 这些地点的区间标签                                                                                      |
| `overture_wof_match` | 每个行政区划所匹配的 Who's On First 记录及其匹配依据（`country`、`wikidata`、`geonames` 或 `name`）     |
| `country_codes`      | `candidate.country_id` 解码对应的国家代码                                                               |
| `placetype_codes`    | `candidate.placetype_id` 解码对应的地点类型                                                             |
| `layer_manifest`     | 本部分的许可证、归属信息、源候选库 MD5、Overture 发布版本与各表行数                                     |

## 已发布文件

| 文件                                          | 地名录版本    | Overture 发布版本 | 去重地点数 |                          大小 | SHA-256                                                            |
| --------------------------------------------- | ------------- | ----------------- | ---------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d` | `2026-11-18.0`    |  1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

`candidate-overture-divisions-2026-12-01d.db` 的行数统计（来源 `candidate-global-2026-12-01d.db`，MD5 `8e7e51980aaf1509395f3924af2cf054`）：`candidate` 1,538,961、`candidate_ancestor` 5,813,064、`candidate_interval` 714,765、`overture_wof_match` 819,782、`country_codes` 255、`placetype_codes` 12。文件摘要与各表行数均镜像记录在 `MANIFEST.json` 中。

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` 可从已构建的候选库生成该文件。

## 许可证

本数据集中的数据采用 Open Database License 1.0 许可。请在数据及由此派生的任何数据库中保留该许可证，并注明 `© OpenStreetMap contributors, Overture Maps Foundation`。
