<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>解析、地理編碼並比對地址——完全離線運作。</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>線上示範</strong></a> ·
  <a href="https://mailwoman.post/developers">開發者中心</a> ·
  <a href="https://mailwoman.post/start">快速開始</a> ·
  <a href="https://mailwoman.post/pricing">定價</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="終端機操作畫面：npx mailwoman parse 將自由文字地址轉換為結構化 JSON 元件" width="760">
</p>

Mailwoman 是一款離線地址智慧平台，專為多語言地址解析、地理編碼與紀錄比對而打造。它能將非結構化的國際地址轉換為結構化欄位（門牌號碼、戶號、街道、城市、州／省、郵遞區號、國家／地區），在國家或私有地址名錄支援下將座標精準定位至建物屋頂與入口，並在您自有的基礎設施內比對重複地址紀錄——無按次查詢費用，也無須仰賴任何第三方 API。

單一 npm 套件即內建 ~22 MiB 的量化全球模型，涵蓋超過 215 個地區的拉丁文與中日韓（CJK）文字。它可於 Node.js、離線隔離容器與瀏覽器中本機執行（透過 ~122 KiB 的 Rust WebAssembly SIMD 核心載入 ~22 MiB 模型），並以不到 1 GB RAM 讀取本機 SQLite 資料層完成全球地理編碼——完全免除 128 GB 搜尋叢集或數 GB 的 libpostal 安裝負擔。

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## 為您的團隊量身打造

- **物流與營運主管：** 在排程派車前即降低配送失敗率。從雜亂的寄件地址中拆解商家名稱、公寓戶號與司機備註，在出貨前即時標記郵政信箱與低精度備援座標，於本機掛載私有倉儲與據點清單，並對每日配送清單執行地理編碼，無任何按配送點計費。
- **企業高階主管與資安負責人：** 以單一企業固定費率授權，取代難以預測的按次地理編碼帳單、30 天座標刪除條款與外部客戶資料次處理器。將擴充後的座標永久保存於您的資料倉儲中，零客戶資料外傳。
- **公部門服務機構：** 離線稽核市級與國家級地址名錄、發布漸進式變更摘要、於隔離網路內提供標準 OGC GIS 端點，並自動產出資料集授權文件，完全不將民眾紀錄傳送至外部雲端。
- **處理地址資料的開發者：** 以一套輕量架構（~22 MiB 模型與低於 1 GB RAM 的 SQLite 資料層）橫跨 Node.js、Cloudflare Workers 與瀏覽器部署，在本機進行重複紀錄比對，或將現有的 Nominatim、Photon 與 libpostal 用戶端直接指向即插即用的本機 HTTP 伺服器。

## 安裝

```sh npm2yarn
npm install mailwoman
```

此指令會安裝 CLI 工具、神經網路執行時期，以及涵蓋拉丁文與 CJK 文字的 ~22 MiB 全球模型。若需進行座標解析，請加裝 `@mailwoman/resolver-wof-sqlite` 並透過 `mailwoman data pull` 下載本機地理資料層。

> [!IMPORTANT]
> 需要 Node.js `^24.24 || >=26.15.1`。

## 命令列工具（CLI）

```sh
# Parse an address into components
mailwoman parse "350 5th Ave, New York, NY 10118"

# Other output formats
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # or: xml, outline

# Resolve components to a Who's On First place + coordinate (needs a gazetteer DB)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocode (admin/postcode coordinate)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## 函式庫

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

[`mailwoman` 套件 README](./packages/mailwoman/README.zh-Hant.md) 說明了函式庫與 CLI 的完整用法。[首次解析教學](https://mailwoman.post/start)展示實際執行的解析呼叫，而[函式庫參考文件](https://mailwoman.post/reference/library)列出所有已發布的公開介面。

## 即插即用伺服器

若您已建置地理編碼架構，以下三款 HTTP 伺服器可直接相容現有用戶端使用的傳輸格式，不需 PostgreSQL、Elasticsearch 或 `osm2pgsql` 匯入流程：

| 套件                                           | 相容協定                                        | 啟動指令                         |
| ---------------------------------------------- | ----------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`、`/reverse`、`/status`    | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon 自動完成 — `/api`、`/reverse`（GeoJSON） | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`、`/expand`（不需要地名錄） | `npx @mailwoman/libpostal serve` |

將 geopy 的 `Nominatim(domain="localhost:8080")` 指向第一個伺服器，正向與反向地理編碼即可持續正常運作。API 會回傳 OpenCage 風格的 `annotations` 區塊，包含 IANA 時區、UN/LOCODE、歐盟 NUTS 代碼、座標格式、日出日落時間與幣別，該區塊由 [`@mailwoman/annotations`](./packages/annotations) 組合產生。另提供託管的 Photon 相容端點可供測試評估：

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

三者的 OpenAPI 3.1 規格皆隨套件附帶，亦可於 [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json) 查閱。

## 系統比較

下表比較各系統運作所需的條件，不涉及準確度比較。Mailwoman 最初分支自 Pelias Parser，並針對另外三套系統提供傳輸格式相容的即插即用替代方案。

|                        | Mailwoman                              | libpostal    | Nominatim             | Photon                        |
| ---------------------- | -------------------------------------- | ------------ | --------------------- | ----------------------------- |
| 資源需求               | ~22 MiB 模型 + SQLite 地名錄           | 數 GB 資料檔 | PostgreSQL + 全球匯入 | Elasticsearch/OpenSearch 索引 |
| 可於瀏覽器執行         | 是（WASM）                             | 否           | 否                    | 否                            |
| 解析 → 標註元件        | 是，附帶節點分數（可選用保序機率校準） | 是           | —                     | —                             |
| 正向 + 反向地理編碼    | 是（Who's On First 地名錄）            | 否（僅解析） | 是                    | 是                            |
| 自動完成／即時輸入提示 | 是（相容 Photon API）                  | 否           | 否                    | 是                            |
| 註解（時區、幣別等）   | 是，OpenCage 風格區塊                  | 否           | 否                    | 否                            |

## 運作方式

整體架構分為兩個部分：

- **模型學習地址語法。** 具確定性的 2,260 萬參數 byte-stem Transformer（~22 MiB int8）在 49 個標籤的郵政結構上執行 BIO 詞元分類，準確標註街道、戶號、城市與郵遞區號，且絕不產生生成式幻覺。
- **地名錄提供地理知識。** 具備來源追蹤的 Who's On First SQLite 資料庫會將解析出的元件對應至真實世界的地點與座標。

推論期間，地名錄知識會作為*軟性輸入特徵*（錨點）送入模型；這些特徵會輔助模型決策，但絕不會強制覆寫結果。若您熟悉大型語言模型中的 RAG，這正是應用於詞元分類的 RAG。每個解析出的元件都會記錄神經解碼器的原始標籤分數，並可選用保序校準表（`createCalibrator`），將對應模型版本的原始分數映射至實測標籤頻率。預設的 Node.js 解析器不套用校準表（詳見[信心分數代表什麼意義](https://mailwoman.post/explanation/confidence-and-limits)）。

如需更詳盡的介紹，請閱讀[什麼是 Mailwoman](https://mailwoman.post/product)。

## 地區支援範圍

統一的全球 byte-stem 模型在單一 49 標籤輸出頭中同時處理拉丁文與 CJK 文字。支援目標宣告於 [`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json)，表中列出的每個國家與文字系統均通過完整測試案例與發行驗證：

| 支援深度          | 國家／地區（輸入文字系統）                                                            | 佐證依據                                                                 |
| ----------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **地址點層級**    | US (`en-Latn`)、FR (`fr-Latn`)、NO (`nb-Latn`)                                        | 完整管線測試案例、國家地址點名錄與保留測試集發行標準（`v25`／`v26`）     |
| **街道層級**      | CA (`en-Latn`)、IN (`en-Latn`)、BR (`pt-Latn`)、MX (`es-Latn`)、ZA (`en-Latn`)        | 街道深度測試案例與各國保留資料集評測標準                                 |
| **城市層級**      | GB、NZ、DE、ES、IT、AT、AU、BE、CH、NL、PL、PT、SE、UY（拉丁文），以及 US (`ja-Jpan`) | 城市深度測試案例、各國座標評測面板與保留測試集發行標準                   |
| **郵遞區號／CJK** | JP (`ja-Jpan`)，以及支援 KR 與 TW 的統一 byte-stem 解析與座標評測集                   | 日本郵遞區號深度測試案例，以及 JP、KR、TW 各 20,000 筆資料列之座標評測集 |

[瀏覽器線上示範](https://mailwoman.post/demo)使用相同的全球模型。各國詳細量測數據與覆蓋詳情列於[範圍宣告](./docs/articles/reference/support.mdx)與[評測報告](./docs/records/evals/)。

## 適用於 AI 代理的興趣點（POI）與空間查詢

並非所有查詢都是地址。「倫敦的中餐廳」屬於區域搜尋，而「哪些歐洲國家的人均中餐廳數量最多？」則屬於比較型空間彙總。Mailwoman 透過 `poi.db`（封裝的 Overture Places 空間圖層）解析單一場所搜尋，並透過 `poi-rollups.db`（以 `mailwoman gazetteer build poi rollups` 建置於 `poi.db` 旁）回答城市、地區與國家級的排行查詢。對於缺乏寬鬆授權資料來源的類別（例如消防栓與郵筒），系統會刻意保留不答，而不會回傳看似有效實為空集合的結果。

[`@mailwoman/mcp`](./packages/mcp) 透過 stdio 向 Codex CLI、Claude Code 及其他 MCP 用戶端提供七項預設唯讀工具：`mailwoman_parse`、`mailwoman_geocode`、`mailwoman_places_in_bbox`、`mailwoman_poi_search`、`mailwoman_poi_aggregate`、`mailwoman_overpass_export` 與 `mailwoman_layer_manifest`。其中 `mailwoman_poi_aggregate` 會以 `source_present` 為基準回報觀測下界計數、標準 Who's On First 人口分母、同類占比（`chinese_restaurant / restaurant`）、明確的跨洲歸屬中繼資料，並在涵蓋不均或分類粒度可能扭曲排行時，提供結構化的溯因假設（`fact`、`deduction`、`estimate`、`hypothesis`）。

```sh
# Search individual venues in or near a place
mailwoman poi "gas station near Springfield, IL" --db poi.db

# List administrative places intersecting a WGS-84 bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Build the sealed poi-rollups.db sidecar for multi-city and multi-country rankings
mailwoman gazetteer build poi rollups
```

請參考 [MCP 設定指南](https://mailwoman.post/guides/use-mcp)、[POI 排行與彙總指南](https://mailwoman.post/guides/aggregate-pois)及[邊界框地點查詢指南](https://mailwoman.post/guides/find-places-in-bbox)。

## 紀錄比對、資料擴充與生態系套件

`mailwoman` 是 `@mailwoman/*` 地址智慧工具組的主要進入點。其他套件涵蓋紀錄比對、格式化、地理資料擴充與代理程式工具：

| 套件                                                           | 功能說明                                                                        |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | 地理編碼優先的紀錄比對器：分塊 → 計分 → 分群（Fellegi-Sunter）                  |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | 將雜亂的地址紀錄解析為已地理編碼的實體，並匯出 GeoJSON                          |
| [`@mailwoman/address-id`](./packages/address-id)               | 用於關聯與去重的穩定地址主鍵（`<state>.<H3-cell>.<hash>`）                      |
| [`@mailwoman/annotations`](./packages/annotations)             | 支援即插即用伺服器的 OpenCage 風格註解組合器                                    |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | 座標 → IANA 時區（以 `node:sqlite` 執行點在多邊形內判斷）                       |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | 地點 → UN/LOCODE 貿易地點代碼                                                   |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | 歐盟座標 → NUTS 統計區域                                                        |
| [`@mailwoman/codex`](./packages/codex)                         | 郵政地址格式化工具（元件 → 依國家規範排版的字串）及其底層參考資料               |
| [`@mailwoman/mcp`](./packages/mcp)                             | 透過 stdio 向代理程式提供解析／地理編碼／POI 搜尋／OverpassQL 匯出的 MCP 伺服器 |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | POI 查詢偵測背後的類別詞典：Overture 分類快照與同義詞表                         |

## 授權條款

Mailwoman 採雙重授權：

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)**（開源使用）。您可以自由使用、修改並重新散布本軟體，但必須分享您的修改內容；若以網路服務形式提供，亦須公開原始碼。
- **商業授權**（閉源／商業使用），免除 AGPL 的原始碼公開義務。請聯絡 `hello@sister.software`。

版本發行說明刊登於 [GitHub Releases 頁面](https://github.com/sister-software/mailwoman/releases)。歐盟官方原始碼鏡像託管於 [openCode](https://gitlab.opencode.de/sister-software/mailwoman)，預訓練模型權重則發布於 [Hugging Face](https://huggingface.co/sister-software)。Mailwoman 亦收錄於 [Interoperable Europe 開放原始碼軟體目錄](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)，並記載於 [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman)。

[隱私權政策](https://mailwoman.post/privacy)載明我們收集與不收集的資料。資助者與贊助商可檢視機器可讀的 [funding.json](https://mailwoman.post/funding.json)。關於社群治理與下架程序，請參閱[社群準則](https://mailwoman.post/community-guidelines)、[資料擷取準則](https://mailwoman.post/data-extraction-guidelines)、[著作權下架](https://mailwoman.post/copyright-takedown)與[資料下架](https://mailwoman.post/data-takedown)。若要私下通報安全性漏洞，請依循 [`SECURITY.md`](./SECURITY.md)。

Mailwoman 中衍生自 [Pelias Parser](https://github.com/pelias/parser) 的部分維持採用 MIT 授權，隨附的第三方資料則依各自條款授權。完整歸屬清單請見 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。

---

## Mailwoman 開發指南

> [!NOTE]
> **本節供在此儲存庫中參與 Mailwoman *開發*的人員閱讀。** 若您僅想*使用* Mailwoman，上方已發布的套件已包含所需的一切，無須複製儲存庫、建置專案或繼續閱讀。

Mailwoman 是一個 Yarn 4 Monorepo：包含一個主套件（`mailwoman`）及構成它的 `@mailwoman/*` 工作區。請先閱讀 [`CONTRIBUTING.md`](./CONTRIBUTING.md) 以掌握導覽地圖（工作區配置、後續閱讀文件與發布流程），並參閱 [`docs/articles/`](./docs/articles/) 了解設計紀錄。

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b across all workspaces
yarn test           # vitest (runs from source, no precompile)
```

### 舊版規則引擎

Mailwoman 起初是 [Pelias Parser](https://github.com/pelias/parser) 的 TypeScript 分支，採用規則式引擎：包含斷詞器、一組辭典／樣式分類器，以及列舉一致解的 `ExclusiveCartesianSolver`。隨著神經網路序列標註器成熟並成為主要解析路徑，規則引擎已退役，並在 v7.0.0 中自程式碼樹移除（`@mailwoman/classifiers` 與 `@mailwoman/core/{solver,classification}` 實作）。最後一個獨立版本為已凍結的 `@mailwoman/classifiers@6.x`。已發布套件的使用者僅會執行神經網路管線。

### 貢獻方式

請 Fork 本儲存庫，於功能分支上向 `main` 開啟 Pull Request，並請附上單元測試。模型開發操作手冊（變更必須通過哪些評測、如何加入訓練資料子集）位於 [`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx)。

## 致謝

本專案建立在 Pelias 社群、OpenStreetMap、Who's On First、OpenAddresses 及廣大開放地理空間生態系的成果之上。詳見 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
