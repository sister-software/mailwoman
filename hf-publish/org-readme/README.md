---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
---

# Sister Software

Sister Software builds [**Mailwoman**](https://github.com/sister-software/mailwoman), a calibrated, retrieval-augmented neural postal-address parser and open-data geocoder that runs locally in Node.js and directly in browsers via ONNX Runtime Web.

- **Interactive map and full geocoder**: [earth.mailwoman.post](https://earth.mailwoman.post)
- **Browser parse-only demo on Hugging Face**: [sister-software/mailwoman-demo](https://huggingface.co/spaces/sister-software/mailwoman-demo)
- **Documentation**: [mailwoman.post/docs](https://mailwoman.post/docs)
- **Source code**: [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## Models

| Repository                                                                                  | Release                 | Architecture                                                   | Scope                                                          |
| ------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8-layer RoPE/RelPos + CRF (21.9 MiB int8 ONNX) | Global and Latin-script postal addresses across 143+ countries |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | Character-window Transformer (29.8 MiB fp32 ONNX, 4,451 chars) | Japanese, Korean, Taiwanese, and Chinese addresses             |

Both models are dual-licensed under **`AGPL-3.0-only OR LicenseRef-Commercial`**. Commercial licenses are granted by Nirrius LLC (d/b/a Sister Software) at [mailwoman.post/license/terms/commercial-2026-11](https://mailwoman.post/license/terms/commercial-2026-11).

## Open Datasets and ODbL 1.0 Section 4.6 Offers

| Dataset                                                                                                                            | License     | Description                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------- |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Overture Divisions independent part of the Mailwoman candidate gazetteer (ODbL 1.0 section 4.6 offer)          |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | OpenStreetMap-derived Parquet training extracts (ODbL 1.0 section 4.6(a) offer)                                |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | Northern Ireland BT unit-postcode rows from the candidate gazetteer (ODbL 1.0 section 4.6(a) offer)            |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | 760-query multilingual evaluation set of world capitals, landmarks, and natural features derived from Wikidata |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | Historical 7-country Who's On First administrative gazetteer and per-locale FST binaries                       |
