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
