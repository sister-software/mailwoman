# Container Runtime Comparison: Debian Slim vs Distroless

**Date:** 2026-12-18
**Commit / Scope:** Stage 3a (`feat/container-hardening-and-attestations`, branched after `#4008` made `onnxruntime-node` optional)
**Measurement Command:** `yarn mwops release smoke-container --json`
**Host Runtime:** Podman (`linux/amd64`)

## Base Image Digests

| Variant                       | Base Image (OCI Index Digest)                                                                                         | Runtime User            | Entrypoint / Default Command                           |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------ |
| `runtime` (default)           | `docker.io/library/node:24.22.3-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530`         | UID `1000` (`node`)     | `CMD ["node", "server.ts"]`                            |
| `runtime-distroless` (opt-in) | `gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe` | UID `65532` (`nonroot`) | `ENTRYPOINT ["/nodejs/bin/node"]`, `CMD ["server.ts"]` |

## Observed Measurements

Both variants were built from the packed local workspace closure of `docker/package.json` (`npm install --omit=dev --ignore-scripts`) and verified under `--read-only`, `--tmpfs /tmp`, `--cap-drop ALL`, and `--security-opt no-new-privileges`.

| Metric                                                                                | `runtime` (slim)               | `runtime-distroless`                       |
| ------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------ |
| Unpacked image size                                                                   | `609,059,595` B (`580.8 MiB`)  | `529,614,989` B (`505.1 MiB`, `-75.8 MiB`) |
| Runtime UID                                                                           | `1000`                         | `65532`                                    |
| `node_modules/onnxruntime-node` present                                               | No                             | No                                         |
| Native `.node` addons in `node_modules`                                               | `7`                            | `7`                                        |
| `.wasm` modules in `node_modules`                                                     | `12`                           | `12`                                       |
| `model.onnx` files in `node_modules`                                                  | `1`                            | `1`                                        |
| Cold `/health` latency                                                                | `2,653 ms`                     | `2,656 ms`                                 |
| First neural `/parse` latency (`Blue Bottle Coffee, 350 5th Ave, New York, NY 10118`) | `62 ms`                        | `60 ms`                                    |
| Offline `--network none` neural parse                                                 | Pass                           | Pass                                       |
| Read-only `/data:ro` `/geocode` (`New York, NY 10118`)                                | Pass                           | Pass                                       |
| Read-only `/data:ro` OGC `/search?q=New%20York`                                       | Pass (`1` feature)             | Pass (`1` feature)                         |
| Graceful `SIGTERM` exit code                                                          | `0`                            | `0`                                        |
| `@mailwoman/libpostal` drop-in override                                               | Pass (`node node_modules/...`) | Pass (`node_modules/...`)                  |

## Operational Tradeoffs and Decision

**Decided:** Ship both targets from the root `Dockerfile` on `linux/amd64` and `linux/arm64`. Keep `runtime` (`node:24.22.3-slim`) as the default stage (`:<version>`, `:latest`) and publish `runtime-distroless` as an opt-in tag (`:<version>-distroless`, `:distroless`).

- **Backward compatibility:** Existing `docker run`, `docker-compose.yml`, and CI command overrides pass `node node_modules/@mailwoman/<server>/out/cli/main.js serve`. The default `runtime` stage remains last in `Dockerfile`, which preserves that command convention for existing callers.
- **Hardened environments:** `runtime-distroless` removes the shell, `apt`, and coreutils, reduces the unpacked footprint by `75.8 MiB`, and matches slim latency within measurement noise (`2,656 ms` vs `2,653 ms` cold health, `60 ms` vs `62 ms` first parse). Operators selecting `:distroless` omit the leading `node` in command overrides and ensure host data volumes are readable by UID `65532` (and writable by UID `65532` during `data pull`).
- **Required writable mount:** Both variants require `--tmpfs /tmp` under `--read-only` for Node.js and SQLite temporary access. Neither variant writes outside `/tmp` during serving.
- **CVE scanning and attestations:** Trivy (`CRITICAL,HIGH`, CVSS v3 >= 7.0) runs automatically in `.github/workflows/docker-publish.yml` and weekly in `.github/workflows/container-security.yml`. Local host lacks native `trivy`, so published digest CVE counts are observed from the first GitHub Actions `Docker publish` run after this change merges.
