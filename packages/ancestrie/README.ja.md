<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/ancestrie

ランク付きトークン自動補完トライ木と親子階層全体を、1つのコンパクトなバイナリファイルに封入します。1回の前方一致走査で、ランク順の補完候補、エイリアス、ペイロード、完全な包含系統を Node またはブラウザで取得できます。ランタイム依存関係もサーバーも不要です。

## インストール

```sh
npm install @mailwoman/ancestrie
```

## クイックスタート

どの環境でもバイナリアーティファクトを構築・封入できます。ビルダーには Node 固有のインポートはありません。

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

## 階層クエリ

封入時に `AncestrieBuilder` は各エントリの主親（`parentIDs[0]`）に対して行きがけ順・帰りがけ順の区間ラベルを割り当てつつ、完全な `parentIDs` リストをそのまま保持します。包含判定は O(1) で実行され、子孫スキャンは連続領域を読み取ります。

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## 主な特徴

- **ブラウザ・エッジ対応** — `DataView` を用いて `fetch(...).then((r) => r.arrayBuffer())` から直接読み込めます。
- **ドメイン非依存** — 任意のトークン、ID、JSON ペイロード、`normalizeToken` 関数を利用できます。
- **決定的なビルド** — 挿入順序にかかわらず、`seal()` はバイト単位で同一の `ANCT` バイナリを生成します。
- **バランスの取れた展開** — `autocomplete()` は完全なトークンと部分入力の末尾トークンを 1 パスで処理し、分岐ごとの展開数を上限管理することで、高密度な部分木がより高ランクの兄弟ノードを押し出さないようにします。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
