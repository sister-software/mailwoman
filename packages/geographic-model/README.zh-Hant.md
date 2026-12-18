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
