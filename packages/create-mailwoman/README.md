# `create-mailwoman`

Bootstrap a ready-to-run Mailwoman project from one command:

```sh
npm create mailwoman
```

Or select a template directly without prompts:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

## Available templates

- `checkout-browser` — Vite + TypeScript single-box browser address parser powered by `@mailwoman/browser-runtime` (`ParserWorkerClient`) and WebAssembly SIMD.
- `api-docker` — Docker Compose deployment for `ghcr.io/sister-software/mailwoman` with read-only data mounts, obligation guards, and a smoke-test script.
- `drop-in-proxy` — Nominatim, Photon, or libpostal compatibility server with a shadow-traffic diffing script.
- `warehouse-dedupe` — Batch CSV/JSONL CRM address parsing and Fellegi-Sunter deduplication with `mailwoman` and `@mailwoman/match`.
- `byod-address-layer` — Private SQLite address layer builder (`custom-address-points` and `os-addressbase`), OGC API Features server, and optional `--with-os` OS Data Hub delegation via `@mailwoman/geocoder-service/os`.

## License

`create-mailwoman` is dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Generated starter files default to `UNLICENSED` so your own application code isn't placed under AGPL by the scaffold boilerplate. Runtime Mailwoman packages retain their own license terms.
