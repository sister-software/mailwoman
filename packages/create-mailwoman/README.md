<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/create-mailwoman/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# create-mailwoman

Go from an empty directory to a running Mailwoman project in one command. Choose from five production-ready starters covering browser WASM parsing, Docker APIs, drop-in geocoder proxies, CRM deduplication, and private BYOD address layers.

## Quick start

Run the interactive wizard:

```sh
npm create mailwoman
```

Or pass flags to scaffold without prompts:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Requires Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Templates

| Template             | What you get                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | Vite + TypeScript single-box browser address parser powered by [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)  |
| `api-docker`         | Docker Compose stack for `ghcr.io/sister-software/mailwoman` with read-only data mounts and a smoke-test script                                          |
| `drop-in-proxy`      | Nominatim, Photon, or libpostal compatibility server with a shadow-traffic diffing script                                                                |
| `warehouse-dedupe`   | Batch CSV and JSONL CRM address parsing and Fellegi-Sunter deduplication with `mailwoman` and `@mailwoman/match`                                         |
| `byod-address-layer` | Private SQLite address-layer builder (`custom-address-points` and `os-addressbase`), OGC API server, and optional `--with-os` Ordnance Survey delegation |

Generated starter files default to `UNLICENSED` so scaffold boilerplate never places your application code under AGPL. Runtime Mailwoman packages keep their own dual license.

## CLI flags

| Flag                           | Description                                                                   |
| ------------------------------ | ----------------------------------------------------------------------------- |
| `-t, --template <name>`        | Starter template name                                                         |
| `--adapter <name>`             | Proxy adapter for `drop-in-proxy` (`nominatim`, `photon`, `libpostal`, `all`) |
| `--with-os`                    | Include opt-in Ordnance Survey Data Hub helper in `byod-address-layer`        |
| `--pm <manager>`               | Package manager for installs (`npm`, `yarn`, `pnpm`, `bun`)                   |
| `--mailwoman-version <semver>` | Pin a specific Mailwoman package version                                      |
| `-y, --yes`                    | Accept defaults without interactive prompts                                   |
| `--install` / `--no-install`   | Run or skip dependency installation                                           |
| `--force`                      | Write into a non-empty target directory                                       |
| `--list`                       | List available templates and exit                                             |
| `-v, --version`                | Print version and exit                                                        |
| `-h, --help`                   | Print help and exit                                                           |

## Next steps

After scaffolding, move into your new project and start the template's entry command:

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
