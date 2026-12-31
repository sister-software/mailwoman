# Security Requirements and Assurance Case

This document defines what users can and cannot expect in security from
Mailwoman and argues why the implementation meets those requirements. It
complements [SECURITY.md](./SECURITY.md) (vulnerability reporting and supported
versions) and
[trust-and-evidence.mdx](./docs/articles/explanation/trust-and-evidence.mdx)
(geographic data lineage and provenance limits).

## 1. Security requirements

### What Mailwoman provides

- **Bounded, schema-validated HTTP and OGC inputs:** Every native and OGC HTTP
  route validates query parameters and JSON bodies against allowlisted Zod
  schemas via `@hono/zod-openapi`, enforces a 2 MiB request body limit, and caps
  address length, bias points, reverse-geocode layers, and batch sizes.
- **Parameterized database access:** Runtime gazetteer and layer queries run
  through Kysely over `node:sqlite` (`@mailwoman/sqlite`) with bound parameters
  and read-only database artifacts.
- **Memory-safe runtime execution:** Published packages run in TypeScript and
  Rust, with compiled neural, tokenizer, recognizer, and registry kernels
  executing inside WebAssembly sandboxes or Rust memory-safe bounds checks.
- **Verified product credentials and model provenance:** Commercial license
  tokens (`mwl1`), training grants (`mwt1`), and model provenance manifests
  (`mwp1`) require valid 64-byte Ed25519 signatures over exact wire bytes
  verified against separate active trust key lists with revocation filtering.
- **TLS-verified outbound downloads and signed releases:** Outbound HTTPS
  clients enforce default TLS 1.2+ certificate verification. Published npm
  tarballs include Sigstore OIDC provenance attestations (`--provenance`), and
  published container images include Cosign keyless OIDC signatures, SLSA
  provenance, SPDX and CycloneDX SBOMs, and CycloneDX VEX attestations.
- **Hardened container runtime:** Published container images pin base images by
  SHA-256 digest, run as unprivileged non-root users (`node` UID 1000 in slim,
  UID 65532 in distroless), strip package managers from the runtime layer, and
  support read-only root filesystems with all Linux capabilities dropped.

### What Mailwoman doesn't provide

- **Statistical parse accuracy is a quality property:** The neural classifier
  produces probabilistic sequence labels. A misparsed or misgeocoded address is
  a quality defect handled through normal issues and evaluation suites.
- **TLS termination and edge controls for local servers:** `mailwoman serve` and
  the container image listen on HTTP port 9895 for local or internal use.
  Operators exposing the server over untrusted networks must place it behind a
  TLS-terminating reverse proxy and configure authentication and rate limiting
  appropriate to their deployment.
- **Protection against malicious local data files:** Locally supplied SQLite
  databases, model binaries, and environment configuration are trusted operator
  inputs.
- **Encryption of caller addresses at rest:** Mailwoman is a stateless parser
  and local resolver. It stores zero caller query history by default.

## 2. Threat model

### Assets in scope

1. **Service availability and memory safety** of the CLI, Node library, browser
   WebAssembly runtime, Cloudflare Workers, and HTTP/OGC API server.
2. **Integrity of published artifacts**, including npm packages, container
   images, model weight bundles, and downloaded geographic databases.
3. **Confidentiality and integrity of Ed25519 signing keys** used for license
   tokens and model provenance manifests.
4. **Integrity of CI and release pipelines** running on GitHub Actions.

### Attacker classes

- **Untrusted API or CLI caller:** Submits malformed JSON, oversized payloads,
  pathological Unicode or punctuation strings, or out-of-range batch and filter
  parameters to trigger crashes, injection, or excessive CPU and memory use.
- **Network attacker (MITM):** Attempts to intercept or tamper with downloaded
  artifacts, npm packages, container images, or outbound API requests.
- **Forged credential presenter:** Supplies tampered, expired, wrong-purpose, or
  revoked `mwl1`, `mwt1`, or `mwp1` tokens to bypass license or provenance
  checks.
- **Supply-chain attacker:** Attempts to compromise third-party npm, Cargo,
  Docker, or GitHub Actions dependencies or steal publishing credentials.

## 3. Trust boundaries

| Boundary                                                   | Data crossing                                                                 | Enforcement and evidence                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TB1`: Untrusted caller to HTTP/OGC API                    | Query parameters, JSON request bodies, address strings, batch arrays          | `packages/api/lib/app.ts` validates all routes with `@hono/zod-openapi` Zod schemas, rejects malformed JSON with HTTP 400, enforces 2 MiB `bodyLimit` (HTTP 413), and applies `packages/api/lib/input-limits.ts` (`MAX_ADDRESS_LENGTH = 1024`, `MAX_BIAS_POINTS = 8`, `MAX_REVERSE_LAYERS = 16`, `MAX_REVERSE_LIMIT = 64`).                                                                                         |
| `TB2`: Application to SQLite gazetteer and layer databases | Parsed address tokens, postcodes, bounding boxes, H3 cell IDs                 | `packages/sqlite` wraps `node:sqlite` with Kysely query builders using bound parameters. Runtime databases mount read-only (`/data:ro` in `Dockerfile` and `docs/articles/guides/deploy.mdx`).                                                                                                                                                                                                                      |
| `TB3`: Remote registries and asset hosts to local runtime  | npm packages, container images, Hugging Face weights, geographic data bundles | Outbound requests (`packages/core/lib/api/APIClient.ts` and native `fetch`) enforce Node.js, browser, and Worker default TLS 1.2+ certificate verification. `packages/core/lib/crypto/hash.ts` checks SHA-256 digests. npm packages ship Sigstore `--provenance` (`.github/workflows/publish.yml`). OCI images ship Cosign OIDC signatures and SLSA/SBOM/VEX attestations (`.github/workflows/docker-publish.yml`). |
| `TB4`: Token presenter to license and provenance verifier  | `mwl1`, `mwt1`, and `mwp1` tokens                                             | `packages/license/lib/product/` and `packages/license/crates/product-license` enforce prefix allowlists, strict base64url and UTF-8 JSON parsing, Zod schemas, valid UTC calendar dates, Ed25519 `verify_strict` over raw ASCII wire bytes, and segregated `license_keys` vs `provenance_keys` lists with revocation filtering (`docs/engineering/reference/product-license-tokens.mdx`).                           |
| `TB5`: Container runtime to host OS                        | HTTP traffic on port 9895, read-only `/data` mount                            | `Dockerfile` pins base images by SHA-256 digest, runs as non-root (`node` UID 1000 or distroless UID 65532), strips npm/yarn/corepack from the slim layer, and documents `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges` in `docs/articles/guides/deploy.mdx`.                                                                                                                           |

## 4. Secure design principles applied

- **Least privilege:** Every GitHub Actions workflow declares explicit top-level
  `permissions` (`6/20` declare `permissions: {}` with per-job grants, and
  `14/20` declare scoped top-level permissions such as `contents: read`).
  `self-hosted` jobs in `pull_request`-triggered workflows require
  same-repository pull requests before running checked-out code. Releases use
  OIDC Trusted Publishing so zero long-lived npm tokens exist in repository
  secrets (`.github/workflows/publish.yml`). Container images run as non-root
  users, and the distroless variant omits shells and package managers.
- **Fail-safe defaults:** Unknown, malformed, expired, or revoked Ed25519 keys
  and tokens fail closed (`invalid`, `unknown_key`, `expired`). Unknown HTTP
  fields or invalid types fail with HTTP 400. TLS certificate verification stays
  enabled everywhere (zero `rejectUnauthorized: false` or
  `NODE_TLS_REJECT_UNAUTHORIZED` overrides in `packages/` or `lib/`).
- **Defense in depth:** Input bounds apply at the HTTP body limit, per-field
  Zod schema, tokenizer window, and container resource layer. Dependency risk is
  layered across weekly Dependabot updates (`.github/dependabot.yml`), weekly
  Trivy container scans with tracked CycloneDX VEX files
  (`.github/workflows/container-security.yml`), GitHub CodeQL, and OpenSSF
  Scorecard (`.github/workflows/scorecard.yml`).
- **Separation of privilege:** Signing private keys reside outside source code
  and public distribution hosts (`$MAILWOMAN_CONFIG_ROOT/license/*.pem`, Worker
  secrets, and Modal secrets), while `trust-register.json` separates
  `license_keys` from `provenance_keys` so neither key class verifies the other.

## 5. Common implementation weaknesses countered

| Weakness class                                                 | Mitigation in Mailwoman                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Verification                                                                                                                                                                                                         |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Injection (`CWE-89`, `CWE-78`)                                 | Parameterized Kysely SQLite queries (`@mailwoman/sqlite`) and argument-array subprocess execution (`@mailwoman/core/scripting/process`) without shell interpolation.                                                                                                                                                                                                                                                                                                                                                              | `oxlint.config.ts`, GitHub CodeQL, unit and integration suites in `.github/workflows/test.yml`.                                                                                                                      |
| Unbounded input and resource exhaustion (`CWE-400`, `CWE-770`) | 2 MiB `bodyLimit`, `MAX_ADDRESS_LENGTH`, `MAX_BIAS_POINTS`, `MAX_REVERSE_LAYERS`, `MAX_REVERSE_LIMIT`, and `batchMax` caps in `packages/api`.                                                                                                                                                                                                                                                                                                                                                                                     | `packages/api` unit tests and `docs/articles/reference/http.mdx`.                                                                                                                                                    |
| Type confusion and unchecked indexing (`CWE-704`, `CWE-129`)   | TypeScript `strict`, `alwaysStrict`, `noUncheckedIndexedAccess`, `useUnknownInCatchVariables`, and `noFallthroughCasesInSwitch` (`@sister.software/tsconfig`), plus Rust bounds checks and `cargo clippy -- -D warnings`.                                                                                                                                                                                                                                                                                                         | `yarn typecheck`, `yarn lint`, and the `rust` job in `.github/workflows/test.yml`.                                                                                                                                   |
| Memory corruption (`CWE-119`, `CWE-787`)                       | All published packages and WebAssembly kernels (`@mailwoman/core`, `@mailwoman/neural`, `@mailwoman/recognizer`, `@mailwoman/registry`) are written in memory-safe TypeScript and Rust.                                                                                                                                                                                                                                                                                                                                           | Workspace inventory and Rust test suites in `.github/workflows/test.yml`.                                                                                                                                            |
| Broken authentication and signature forgery (`CWE-347`)        | RFC 8032 Ed25519 signatures via WebCrypto (`crypto.subtle`) and Rust `ed25519-dalek` (`verify_strict`), cross-checked by shared fixtures under `packages/license/test/fixtures/product/`.                                                                                                                                                                                                                                                                                                                                         | Cross-implementation fixture tests in `packages/license` and `packages/core/lib/crypto/ed25519.test.ts`.                                                                                                             |
| Supply-chain compromise (`CWE-1357`, `CWE-1104`)               | Commit-SHA pinning on security and container actions (`31/158` external `uses:` steps across 20 workflows, with remaining steps on major version or toolchain tags), `persist-credentials: false` on `11/40` checkout steps (release, container, scorecard, and board-pin jobs), same-repo guards on `pull_request` `self-hosted` jobs, weekly Dependabot across npm/Cargo/Actions/Docker, weekly Trivy CVSS >= 7.0 scans, SPDX/CycloneDX SBOMs (`docs/static/sbom/`), npm OIDC `--provenance`, and Cosign keyless image signing. | `.github/workflows/scorecard.yml`, `.github/workflows/container-security.yml`, `.github/workflows/publish.yml`, `.github/workflows/docker-publish.yml`, and `workflow-self-hosted-fork-guard` in `lib/repo-health/`. |
