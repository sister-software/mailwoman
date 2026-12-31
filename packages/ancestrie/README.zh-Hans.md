<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/ancestrie

将带排序权重的词元自动补全前缀树（Trie）及其完整的父子层级结构封装进单个紧凑的二进制文件。只需一次前缀遍历，即可在 Node 或浏览器中返回按排名排序的补全结果、别名、载荷以及完整的包含关系谱系，零运行时依赖且无需服务器。

## 安装

```sh
npm install @mailwoman/ancestrie
```

## 快速开始

在任意环境中构建并封装二进制产物——构建器不包含任何 Node 导入：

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

## 层级查询

在封装时，`AncestrieBuilder` 会基于每个条目的主父节点（`parentIDs[0]`）分配先序和后序区间标签，同时原样保留完整的 `parentIDs` 列表。包含关系检查以 O(1) 时间运行，后代扫描只需读取一段连续区间：

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## 特性亮点

- **适配浏览器与边缘环境**——可通过 `DataView` 直接从 `fetch(...).then((r) => r.arrayBuffer())` 加载。
- **领域无关**——自由传入自定义的词元、ID、JSON 载荷以及 `normalizeToken` 函数。
- **确定性构建**——无论插入顺序如何，`seal()` 都会生成逐字节一致的 `ANCT` 二进制文件。
- **均衡展开**——`autocomplete()` 在单次遍历中同时处理完整词元和部分输入的末尾词元，并限制单分支展开数量，防止密集子树挤占高排名兄弟节点的位置。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
