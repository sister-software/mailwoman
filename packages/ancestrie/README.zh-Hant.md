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
