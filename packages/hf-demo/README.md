# `@mailwoman/hf-demo`

Private static browser application published to the Hugging Face Space [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

All parsing runs client-side in the visitor's browser using Mailwoman's Rust `wasm32-simd128` kernel (`neural-infer-simd.wasm`) over packed int8 `model.mwn1` weights, postcode anchors, pair indexes, and slim FST fetched directly from [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us). The displayed model version comes from the fetched `model-card.json`.

## Commands

| Command                                     | Output                                                          |
| ------------------------------------------- | --------------------------------------------------------------- |
| `yarn workspace @mailwoman/hf-demo dev`     | Vite development server on port 7783                            |
| `yarn workspace @mailwoman/hf-demo build`   | Static Space bundle in `dist/` (including `dist/README.md`)     |
| `yarn workspace @mailwoman/hf-demo preview` | Preview server for `dist/` on port 7773                         |
| `yarn vitest run packages/hf-demo`          | Unit tests for Hugging Face Hub loading and model-card metadata |

`.github/workflows/hf-space-sync.yml` builds `dist/` and syncs it to `sister-software/mailwoman` (`--repo-type space`) when `HF_TOKEN` is configured.
