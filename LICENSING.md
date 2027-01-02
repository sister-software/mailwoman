# Mailwoman Licensing

Mailwoman is offered under a commercial license (`LicenseRef-Commercial`) from Nirrius LLC (doing business as Sister Software) and under the GNU Affero General Public License v3.0 (`AGPL-3.0-only`).
Copyright © Teffen Ellis and Mailwoman contributors.

You may choose either branch for every release of the core platform:

- **Commercial (`LicenseRef-Commercial`):** Use Mailwoman and its published pretrained models inside proprietary products, internal services, browser WebAssembly bundles, and hosted SaaS without AGPL share-alike or section 13 network source-offer obligations for covered first-party code and models. Self-service `Pro` and `Business` terms and Enterprise agreements are published at [mailwoman.post/pricing](https://mailwoman.post/pricing) and [mailwoman.post/license](https://mailwoman.post/license). A non-executing reference template is in [`COMMERCIAL-LICENSE.md`](./COMMERCIAL-LICENSE.md).
- **Open Source (`AGPL-3.0-only`):** Use, study, modify, and redistribute Mailwoman under the GNU Affero General Public License v3.0 ([`LICENSE.md`](./LICENSE.md)). Internal evaluation and internal back-office processing do not expose a network service to external users under AGPL section 13.

## Layered Monorepo Policy

The monorepo applies a single machine-enforced policy in `packages/license/lib/workspace-policy.ts`, checked across every `package.json`, source SPDX header, and published npm tarball:

| Layer                                                                                     | SPDX Expression                          | Intended Packages                                                                                                                                                            | Enforcement                                                                                                                                                       |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core platform, runtime, neural weights, database builders, framework plugins, and trainer | `AGPL-3.0-only OR LicenseRef-Commercial` | Default for all workspaces, and hard-locked for `packages/mailwoman`, `packages/core`, `packages/license`, `packages/trainer`, and every `packages/neural-weights-*` package | Root `LICENSE.md` + `COMMERCIAL-LICENSE.md`. The policy guard refuses permissive reclassification                                                                 |
| Thin HTTP / RPC client SDKs and standards registries                                      | `Apache-2.0`                             | Explicit allowlist in `WORKSPACE_LICENSE_POLICY` plus generated HTTP clients and CI/IaC wrappers                                                                             | Must ship a plain `LICENSE` matching `LICENSES/Apache-2.0.txt` (plus `NOTICE` when bundling attributed open data), with zero incompatible dependencies or imports |
| Pure TypeScript types, primitives, scaffolders, and wire glue                             | `MIT`                                    | Explicit allowlist in `WORKSPACE_LICENSE_POLICY` plus starter templates and tap metadata                                                                                     | Must ship a plain `LICENSE` matching `LICENSES/MIT.txt` in `files` and the tarball, with zero incompatible dependencies or imports                                |

### Current Permissive Carve-Outs

Every core workspace in this repository remains under `AGPL-3.0-only OR LicenseRef-Commercial`.
The following standalone client SDKs, scaffolders, CI/deployment wrappers, and public-domain data repositories ship under permissive OSI licenses:

| Artifact or Repository                         | Location                                                | License      | Scope                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------- |
| `create-mailwoman` (npm)                       | `packages/create-mailwoman`                             | `MIT`        | Standalone project scaffolder CLI (zero `@mailwoman/*` dependencies)                           |
| `@mailwoman/sdk` (npm)                         | `packages/sdk`                                          | `MIT`        | Zero-Node shared primitives, canonical UI locales, and HTTP wire types for Mailwoman SDKs      |
| `@mailwoman/logger` (npm)                      | `packages/logger`                                       | `MIT`        | Structured Pino-backed and browser/workerd-safe logger with Ink transport sink                 |
| `@mailwoman/platform-node` (npm)               | `packages/platform-node`                                | `MIT`        | Node.js filesystem, process, module, environment, archive, and byte-source runtime primitives  |
| `@mailwoman/transport` (npm)                   | `packages/transport`                                    | `MIT`        | Paced HTTP client, disk response cache, OGC/CKAN helpers, and HTML DOM parsing                 |
| `@mailwoman/codex` (npm)                       | `packages/codex`                                        | `Apache-2.0` | Per-country postal formats, standards, designators, and script folds (+ `NOTICE`)              |
| `@mailwoman/registry` (npm)                    | `packages/registry`                                     | `Apache-2.0` | Typed ISO 3166, IATA, BCP 47, ISO 15924, ISO 639, and country-grouping registries (+ `NOTICE`) |
| `@mailwoman/maplibre-geocoder` (npm)           | `packages/maplibre-geocoder`                            | `Apache-2.0` | Zero-React MapLibre GL JS geocoder control and typed HTTP API client                           |
| `mailwoman-client` (PyPI & crates.io)          | `packages/mailwoman/tools/generate-clients.ts`          | `Apache-2.0` | Generated Python (`httpx`) and Rust (`progenitor`) HTTP clients for Mailwoman API servers      |
| `mailwoman/helm-charts`                        | `github.com/mailwoman/helm-charts`                      | `Apache-2.0` | Kubernetes Helm chart for deploying Mailwoman containers                                       |
| `mailwoman/cloud-deploy`                       | `github.com/mailwoman/cloud-deploy`                     | `Apache-2.0` | Cloud deployment IaC templates (AWS, GCP, and Kubernetes)                                      |
| `mailwoman/register-validate-action`           | `github.com/mailwoman/register-validate-action`         | `Apache-2.0` | GitHub Action and GitLab CI template wrapping `mailwoman register validate`                    |
| `mailwoman/municipal-register-qa-example`      | `github.com/mailwoman/municipal-register-qa-example`    | `CC0-1.0`    | Synthetic municipal address register snapshots and starter QA workflow                         |
| `mailwoman/homebrew-tap`                       | `github.com/mailwoman/homebrew-tap`                     | `MIT`        | Homebrew tap metadata (formula `license` still records the AGPL-3.0-only binary)               |
| `mailwoman/whosonfirst-outcomes`               | `github.com/mailwoman/whosonfirst-outcomes`             | `CC0-1.0`    | Public-domain outcome vocabulary data                                                          |
| `mailwoman/python-starter` & `rust-starter`    | `github.com/mailwoman/{python,rust}-starter`            | `MIT`        | Copier and `cargo-generate` application starter templates                                      |
| `mailwoman/karrio-mailwoman` & `mailwoman-oed` | `github.com/mailwoman/{karrio-mailwoman,mailwoman-oed}` | `MIT`        | Thin HTTP integrations for Karrio and Open Exposure Data                                       |

Every monorepo override is registered in `packages/license/lib/workspace-policy.ts`.
`package-license`, `oxlint`, `spdx-header`, and `verify-tarball` verify the package license, SPDX headers, plain `LICENSE` (and `NOTICE` where required) against `LICENSES/`, and the `PermissivenessTier` dependency lattice.
In-process database extensions (`mailwoman/duckdb-mailwoman`, `mailwoman/pg_mailwoman`) remain `AGPL-3.0-only OR LicenseRef-Commercial`, and `mailwoman/qgis` remains `GPL-2.0` as required by the QGIS plugin repository.

## Why Other Licenses Are Not Used for Core

- **Why `AGPL-3.0-only` instead of `EUPL-1.2`:** EUPL-1.2 Article 15 defaults non-EU licensors to Belgian law (splitting Delaware-based Nirrius LLC across two legal regimes), Article 5's compatibility appendix creates an ambiguous downstream path through permissive-to-copyleft bridges, and enterprise SCA scanners flag EUPL alongside AGPL.
- **Why OSI dual-licensing instead of source-available (`FSL`, `BSL`, `PolyForm`) or custom riders:** Source-available licenses forfeit OSI Open Source status (disqualifying Mailwoman from the European Commission's Interoperable Europe OSS Catalogue and Germany's openCode.de) and permit commercial self-hosting by non-competing enterprises without a paid license. Custom restrictions attached to AGPL conflict with AGPL section 7 and void OSI status.

## Third-Party Components and Reference Data

Neither the AGPL branch nor a commercial license from Sister Software relicenses third-party dependencies or external reference datasets.
Third-party software notices live in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
Data bundle rights, CycloneDX 1.5 data SBOMs, and pretrained package provenance live in [`docs/engineering/reference/artifact-rights-inventory.mdx`](./docs/engineering/reference/artifact-rights-inventory.mdx) and at [mailwoman.post/license](https://mailwoman.post/license).
