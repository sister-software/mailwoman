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

# @mailwoman/address-id

正規化・ジオコーディング済みのあらゆる住所を、そのまま `GROUP BY` や `JOIN ON` に使える安定したコンテンツアドレス型プライマリキーへ変換します。同じ場所を表す 2 つのレコードは、中央レジストリやシーケンス生成器、あいまい照合パスなしで同一のキーを生成します。

## インストール

```sh
npm install @mailwoman/address-id
```

## クイックスタート

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## キー形式

キーは `<cc>[-<region>].<H3-cell>.<hash>` の形式をとります（`country` を省略した場合は `<state>.<H3-cell>.<hash>`）：

- **スコーププレフィックス** — 任意の行政区画を含む ISO 3166-1 alpha-2 国コード（`fr`、`us-tx`、`jp-13`）で、範囲スキャン向けに順序付けられています。
- **H3 セル** — ジオコーダー間のわずかな座標の揺れを吸収する解像度 9 の六角形（一辺約 174 m）。
- **コンテンツハッシュ** — [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) によって正規化された住所に対する 64 ビット SHA-256 プレフィックスであり、大文字・小文字や句読点の違いがあっても同一のハッシュになります。

誤字や欠損を含むレコード間のあいまい照合も必要な場合は、`createPostalAddressID` と [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) を組み合わせてください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソース共有義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
