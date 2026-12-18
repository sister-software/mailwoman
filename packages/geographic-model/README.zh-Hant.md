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

# @mailwoman/geographic-model

以可驗證的溯源資訊為穩定的地理概念、活動可供性與外部詞彙對應建立模型——編譯為具決定性的 O(1) 查詢產物，絕不將排序權重混入您的語意中。

## 安裝

```sh
npm install @mailwoman/geographic-model
```

## 快速開始

載入隨套件封裝的已編譯模型，並直接查詢概念、祖先概念與外部對應：

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## 結構描述與編譯器

驗證並編譯您自己的地理模型文件，查詢時期無需圖形走訪：

- `validateGeographicModelDocument(input)` 與 `parseGeographicModelDocument(input)` 檢查結構、跨表參照、`isA` 循環與反向互易性，並附帶 JSONPath 位置回報每項問題。
- `compileGeographicModel(input)` 具體化遞移的 `isA` 繼承閉包，並記錄產生每項衍生事實的所有輸入來源。
- `serializeCompiledModel(model)` 輸出依字碼點順序排列鍵值的標準、逐位元組一致的 JSON。
- 來自 `@mailwoman/geographic-model/load` 的 `loadGeographicModelDirectory(root)` 可將 JSON 原始檔目錄合併為單一經驗證的文件。

撰寫的概念、來源觀察與衍生事實皆採用獨立的品牌識別碼型別，並排除數值評分欄位，讓世界知識與學習而得的排序模型保持分離。

## 授權

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請見 [mailwoman.post/license](https://mailwoman.post/license)。
