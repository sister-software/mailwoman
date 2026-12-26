# Mailwoman Licensing

Mailwoman is offered under a commercial license (`LicenseRef-Commercial`) from Nirrius LLC (doing business as Sister Software) and under the GNU Affero General Public License v3.0 (`AGPL-3.0-only`).
Copyright © Teffen Ellis and Mailwoman contributors.

You may choose either branch for every release of the core platform:

- **Commercial (`LicenseRef-Commercial`):** Use Mailwoman and its published pretrained models inside proprietary products, internal services, browser WebAssembly bundles, and hosted SaaS without AGPL share-alike or section 13 network source-offer obligations for covered first-party code and models. Self-service `Pro` and `Business` terms and Enterprise agreements are published at [mailwoman.post/pricing](https://mailwoman.post/pricing) and [mailwoman.post/license](https://mailwoman.post/license). A non-executing reference template is in [`COMMERCIAL-LICENSE.md`](./COMMERCIAL-LICENSE.md).
- **Open Source (`AGPL-3.0-only`):** Use, study, modify, and redistribute Mailwoman under the GNU Affero General Public License v3.0 ([`LICENSE.md`](./LICENSE.md)). Internal evaluation and internal back-office processing do not expose a network service to external users under AGPL section 13.

## Layered Monorepo Policy

The monorepo applies a single machine-enforced policy in `packages/core/lib/repo/workspace-license-policy.ts`, checked across every `package.json`, source SPDX header, and published npm tarball:

| Layer                                                                                     | SPDX Expression                          | Intended Packages                                                                                                                                        | Enforcement                                                                                               |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Core platform, runtime, neural weights, database builders, framework plugins, and trainer | `AGPL-3.0-only OR LicenseRef-Commercial` | Default for all workspaces, and hard-locked for `packages/mailwoman`, `packages/core`, `packages/trainer`, and every `packages/neural-weights-*` package | Root `LICENSE.md` + `COMMERCIAL-LICENSE.md`. The policy guard refuses permissive reclassification         |
| Thin HTTP / RPC client SDKs                                                               | `Apache-2.0`                             | Explicit allowlist in `WORKSPACE_LICENSE_OVERRIDES` when a standalone client SDK is published                                                            | Must ship a local Apache-2.0 `LICENSE` or `LICENSE.md` file in `package.json` `files` and the npm tarball |
| Pure TypeScript types, OGC schemas, and wire glue                                         | `MIT`                                    | Explicit allowlist in `WORKSPACE_LICENSE_OVERRIDES` when a pure schema or glue package is published                                                      | Must ship a local MIT `LICENSE` or `LICENSE.md` file in `package.json` `files` and the npm tarball        |

### Current Permissive Carve-Outs

No workspace currently declares a permissive override (`WORKSPACE_LICENSE_OVERRIDES` is empty).
Every existing workspace in this repository ships under `AGPL-3.0-only OR LicenseRef-Commercial`.
When a thin client SDK (`Apache-2.0`) or pure schema package (`MIT`) is added, its directory is registered in `packages/core/lib/repo/workspace-license-policy.ts` and recorded in this table so `package-license`, `oxlint`, `spdx-header`, and `verify-tarball` enforce its package license, SPDX file headers, and bundled `LICENSE` file together.

## Why Other Licenses Are Not Used for Core

- **Why `AGPL-3.0-only` instead of `EUPL-1.2`:** EUPL-1.2 Article 15 defaults non-EU licensors to Belgian law (splitting Delaware-based Nirrius LLC across two legal regimes), Article 5's compatibility appendix creates an ambiguous downstream path through permissive-to-copyleft bridges, and enterprise SCA scanners flag EUPL alongside AGPL.
- **Why OSI dual-licensing instead of source-available (`FSL`, `BSL`, `PolyForm`) or custom riders:** Source-available licenses forfeit OSI Open Source status (disqualifying Mailwoman from the European Commission's Interoperable Europe OSS Catalogue and Germany's openCode.de) and permit commercial self-hosting by non-competing enterprises without a paid license. Custom restrictions attached to AGPL conflict with AGPL section 7 and void OSI status.

## Third-Party Components and Reference Data

Neither the AGPL branch nor a commercial license from Sister Software relicenses third-party dependencies or external reference datasets.
Third-party software notices live in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
Data bundle rights, CycloneDX 1.5 data SBOMs, and pretrained package provenance live in [`docs/engineering/reference/artifact-rights-inventory.mdx`](./docs/engineering/reference/artifact-rights-inventory.mdx) and at [mailwoman.post/license](https://mailwoman.post/license).
