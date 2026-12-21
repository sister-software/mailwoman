<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/resolver

將解析後的 `AddressTree` 片段解析為真實地點、座標與行政隸屬層級。`@mailwoman/resolver` 負責候選地點排序、地理一致性檢查與精確度排序，同時不依賴任何特定的資料庫或傳輸協定。

## 安裝

```sh
npm install @mailwoman/resolver
```

## 快速開始

將 `createWOFResolver` 與任意 `ResolverBackend` 搭配使用，例如 Node 中的 [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) 或瀏覽器中的 [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm)：

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` 會回傳一個新的 `AddressTree`，其中成功比對的節點包含 `lat`、`lon`、帶來源前綴的 `placeID`（如 `wof:85940195`）與解析器中繼資料。未比對到的片段保持不變。

## 與後端無關的設計

`createWOFResolver` 接受任何符合 `@mailwoman/core/resolver` 中 `ResolverBackend` 介面的物件。當本機地名庫不可用時，可使用 `@mailwoman/resolver` 的 `RemoteResolver` 透過 HTTP 委派完成地址樹解析。

所有後端皆遵守兩項不變式：

- **缺失的座標維持缺失。** 未定位的地名庫紀錄（`0, 0`）絕不會寫入 `lat` 或 `lon`，因此 `node.lat != null` 始終代表真實位置。
- **未解析的片段維持未解析。** 解析器絕不會憑空捏造質心，也不會丟棄查詢失敗的已解析片段。

## 一致性與排序

逐片段獨立解析會在同名地點之間產生地理衝突。解析器會執行涵蓋整棵樹的走訪以維持結果一致：

| 子路徑                                           | 角色                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | `createWOFResolver` 的由上而下樹走訪                              |
| `@mailwoman/resolver/admin/winner`               | 用於選出最佳地點的 `adminLadderForNodes` 與 `resolvedSpecificity` |
| `@mailwoman/resolver/admin/containment`          | 依行政包含關係劃分候選地點                                        |
| `@mailwoman/resolver/postcode/country-coherence` | 驗證郵遞區號格式是否與推斷的國家相符                              |
| `@mailwoman/resolver/postcode/shape-coherence`   | 依據國家語法排除不合理的郵遞區號片段                              |
| `@mailwoman/resolver/span-rescore`               | 利用已解析的相鄰節點作為歧義片段的佐證                            |
| `@mailwoman/resolver/street/evidence`            | 依據街道層級比對結果為城鎮/地區排序                               |
| `@mailwoman/resolver/plausibility`               | 偵測落在預期國家之外的已解析座標                                  |
| `@mailwoman/resolver/remote-resolver`            | `RemoteResolver` HTTP 用戶端                                      |

郵遞區號精確度會依各國郵政制度調整：單元級郵遞區號（如英國單元郵遞區號、荷蘭 PC6 與加拿大都會 LDU）以及精細的德國郵遞區號排序高於城鎮/地區，而粒度較粗的區域郵遞區號則排在其下。

## 相關套件

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — 供 Node.js 使用的 SQLite Who's On First 後端
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — 透過 WebAssembly 與 HTTP 範圍請求運作的瀏覽器 Who's On First 後端
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `AddressTree` 與 `ResolverBackend` 型別
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼公開義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
