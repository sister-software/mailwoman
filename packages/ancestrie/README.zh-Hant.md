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

# @mailwoman/ancestrie

將帶排序權重的權杖自動完成前綴樹（Trie）與完整的父子階層結構封裝進單一精簡二進位檔案。只需一次前綴走訪，即可在 Node 或瀏覽器中回傳依排名排序的補全結果、別名、酬載與完整包含關係譜系，零執行期相依性且無須伺服器。

## 安裝

```sh
npm install @mailwoman/ancestrie
```

## 快速開始

在任何環境中建置並封裝二進位產物——建置器不含任何 Node 匯入：

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## 階層查詢

在封裝時，`AncestrieBuilder` 會針對每個項目的主父節點（`parentIDs[0]`）指派前序與後序區間標籤，同時原樣保留完整的 `parentIDs` 清單。包含關係檢查以 O(1) 時間執行，後代掃描則直接讀取一段連續範圍：

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## 特色亮點

- **支援瀏覽器與邊緣運算**——透過 `DataView` 直接從 `fetch(...).then((r) => r.arrayBuffer())` 載入。
- **領域無關**——可自由帶入自訂權杖、ID、JSON 酬載與 `normalizeToken` 函式。
- **決定性建置**——無論插入順序為何，`seal()` 都會產出逐位元組完全一致的 `ANCT` 二進位檔。
- **平衡展開**——`autocomplete()` 在單次走訪中同時處理完整權杖與部分輸入的最後一個權杖，並限制每個分支的展開數量，避免密集子樹排擠排名更高的同層節點。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
