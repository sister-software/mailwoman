<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
