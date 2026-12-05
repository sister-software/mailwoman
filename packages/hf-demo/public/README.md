---
title: Mailwoman Address Parser
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: true
license: agpl-3.0
models:
  - sister-software/mailwoman-en-us
custom_headers:
  cross-origin-embedder-policy: require-corp
  cross-origin-opener-policy: same-origin
  cross-origin-resource-policy: cross-origin
---

# Mailwoman — Browser Address Parser Demo

Parse postal addresses locally in your browser with Mailwoman's Rust `wasm32-simd128` kernel (`neural-infer-simd.wasm`). This Static Space loads the unified global byte-stem model (`model.mwn1`), `model-card.json`, postcode anchors, pair indexes, and slim decoder FST directly from [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) on Hugging Face Hub without sending your input to a server.

For interactive map tiles and full gazetteer geocoding, open [earth.mailwoman.post](https://earth.mailwoman.post).
