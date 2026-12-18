---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
---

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

# Sister Software

Sister Software は、Node.js 上でローカル実行でき、ONNX Runtime Web を通じてブラウザ上でも直接動作する、キャリブレーション済みの検索拡張ニューラル郵便住所パーサーおよびオープンデータジオコーダー [**Mailwoman**](https://github.com/sister-software/mailwoman) を開発しています。

- **インタラクティブ地図と完全なジオコーダー**: [earth.mailwoman.post](https://earth.mailwoman.post)
- **Hugging Face 上の解析専用ブラウザデモ**: [sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **ドキュメント**: [mailwoman.post/docs](https://mailwoman.post/docs)
- **ソースコード**: [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## モデル

| リポジトリ                                                                                  | リリース                | アーキテクチャ                                              | 対象範囲                                            |
| ------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8層 RoPE/RelPos + CRF (21.9 MiB int8 ONNX)  | 143+ か国のグローバルおよびラテン文字表記の郵便住所 |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | 文字ウィンドウ Transformer (29.8 MiB fp32 ONNX, 4,451 文字) | 日本、韓国、台湾、中国の住所                        |

どちらのモデルも **`AGPL-3.0-only OR LicenseRef-Commercial`** のデュアルライセンスです。商用ライセンスは Nirrius LLC (d/b/a Sister Software) より [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01) にて提供されています。

## オープンデータセットおよび ODbL 1.0 Section 4.6 オファー

| データセット                                                                                                                       | ライセンス  | 説明                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------ |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Mailwoman 候補ガゼティアにおける Overture Divisions 独立部分 (ODbL 1.0 section 4.6 offer)        |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | OpenStreetMap 由来の Parquet 学習用抽出データ (ODbL 1.0 section 4.6(a) offer)                    |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | 候補ガゼティアに含まれる北アイルランドの BT 単位郵便番号データ行 (ODbL 1.0 section 4.6(a) offer) |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | Wikidata 由来の世界の首都・ランドマーク・自然地形に関する 760 クエリの多言語評価セット           |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | 7 か国分の履歴 Who's On First 行政ガゼティアおよびロケール別 FST バイナリ                        |
