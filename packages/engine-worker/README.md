# @mailwoman/engine-worker

This private workspace holds `mailwoman-engine`, the plain Cloudflare Worker that answers `POST /v1/parse`,
`POST /v1/geocode`, and `GET /health` for the hosted geocoder. `mailwoman-api` binds it as `API_BACKEND`, so admission,
CORS, telemetry, and rate limiting stay in the API Worker. Every gazetteer, landmark, address-point, street, and crossing lookup goes
to `mailwoman-gazetteer` over the `GAZETTEER` service binding, keeping SQLite chunk caches out of the classifier isolate.

The Worker fits inside Cloudflare Workers' 128 MiB isolate ceiling without Cloudflare Containers, using the same Rust
`wasm32-simd128` kernel (`neural-infer-simd.wasm`) and slim `v12.2.0` artifacts that browser local mode now defaults
to. On `v12.2.0` artifacts, the deployed bundle measures 5,319.12 KiB (1,048.40 KiB gzipped) with 107 ms startup.

## What it runs

The first request in an isolate loads the `en-us` releases manifest's default release through
`mailwoman/browser-runtime` (`loadReleaseAssets`) with all four compact-artifact flags enabled (`preferPackedModel`,
`preferBinaryLexicons`, `preferGBSectorPostcodes`, `preferSlimFST`):

- `model.mwn1` (21.78 MiB flat 16-byte-aligned int8 weights) executed by the Rust `wasm32-simd128` kernel
  (`neural-infer-simd.wasm`, 83.6 KB, 25.31 MiB linear memory, 0 MiB growth)
- Zero-copy `GLX1`/`PSM1` binary lexicons (including `locality-surface-lexicon-v7.bin`, 10.23 MiB)
- Sector-aggregated Great Britain postcodes (`postcode-gb-sectors.bin`, 126.1 KiB / 12,915 records)
- Slim decoder-only v7 FST (`fst-en-US-slim.bin`, 12.51 MiB, 0 B auxiliary heap), street-morphology matcher, pair
  indexes, and anchor regions

Because `workerd` refuses to compile WebAssembly from raw bytes, Wrangler bundles three `.wasm` runtimes at deploy time
and `lib/bundled-wasm.ts` wires them once per isolate:

- `mtf.wasm` (`@mailwoman/mtf/wasm/mtf.wasm`) for the tokenizer
- `recognizer.wasm` (`@mailwoman/recognizer/wasm/recognizer.wasm`) for postal shapes
- `neural-infer-simd.wasm` via `@mailwoman/neural/wasm/source` (`workerd` export condition)

Routes:

- `/v1/parse` runs `runClassifyStage`, the stage Earth's local mode runs, so the request's `input_mode` has no effect.
- `/v1/geocode` resolves the parsed tree through the gazetteer cascade (places plus Wikidata and OpenStreetMap landmarks
  via `GAZETTEER.findPlace` and `GAZETTEER.findLandmarks`), resolves exact rooftop address points from R2 address-layer
  manifests (`GAZETTEER.findAddressPoint`), falls back to street and crossing resolution (`GAZETTEER.findStreets` and
  `GAZETTEER.findCrossings`), and projects the result with `extractGeocodeResult`. Set the optional
  `MAILWOMAN_SOURCE_ORDER` Worker variable (`registers-first`, `osm-first`, or `osm-first-strict`) to forward a default
  source order to gazetteer street, crossing, and landmark lookups (unrecognized non-empty values return HTTP 500).
- `/health` reports `engine: "worker"`, the loaded (or fallback) model version, and active dataset versions.

## Deployment

`wrangler.toml` disables `workers.dev`. The `engine` target is registered in `lib/release-kit/deploy/targets.ts` and
deployed by `.github/workflows/deploy.yml`. See
[`docs/engineering/reference/hosted-and-browser-runtime.mdx`](../../docs/engineering/reference/hosted-and-browser-runtime.mdx)
and [`docs/engineering/reference/runtime-artifacts.mdx`](../../docs/engineering/reference/runtime-artifacts.mdx).

## Run the three Workers together

From this directory:

```sh
yarn wrangler dev -c ../api-worker/wrangler.local-engine.toml -c wrangler.toml -c ../gazetteer-worker/wrangler.toml
```

Under `wrangler dev` the gazetteer Worker reads `candidate.db` from a local R2 store, and that store starts empty. The public file is 2.88 GB, so
seed the store with a small database for local work:

```sh
yarn wrangler r2 object put mailwoman-public/mailwoman/gazetteer/<version>/candidate.db --local --file <fixture.db> \
  -c ../gazetteer-worker/wrangler.toml
```

## Run the tests

`lib/engine.test.ts` runs in the root fast suite with a fake pipeline and a fake lookup.

```sh
yarn vitest run packages/engine-worker
```
