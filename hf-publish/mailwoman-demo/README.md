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
  - sister-software/mailwoman-cjk
custom_headers:
  cross-origin-embedder-policy: require-corp
  cross-origin-opener-policy: same-origin
  cross-origin-resource-policy: cross-origin
---

# Mailwoman — Browser Address Parser Demo

Parse postal addresses locally in your browser with ONNX Runtime Web. This Static Space loads the published [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0`, byte-stem) and [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk) (`v0.0.3`, character-path) ONNX models directly from Hugging Face Hub resolve URLs without sending your input to a server.

For interactive map tiles and full gazetteer geocoding, open [earth.mailwoman.post](https://earth.mailwoman.post).
