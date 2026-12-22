# `ghcr.io/sister-software/mailwoman` — the container image

One `docker run` command starts a geocoding endpoint without a Node toolchain or a build step. The
image installs the published `@mailwoman/*` npm packages and includes the model weights, so the
container runs the same code an npm consumer gets. The gazetteer stays outside the image and mounts
read-only at `/data`.

Each release publishes two multi-arch (`linux/amd64`, `linux/arm64`) OCI image variants:

- **Default slim (`:<version>`, `:latest`):** Built on `node:24.24-trixie-slim`, runs as UID `1000` (`node`), `CMD ["node", "server.ts"]`. Keeps existing drop-in `node <script>` command overrides intact.
- **Opt-in distroless (`:<version>-distroless`, `:distroless`):** Built on `gcr.io/distroless/nodejs24-debian13:nonroot`, runs as UID `65532`, no shell or package manager, `ENTRYPOINT ["/nodejs/bin/node"]`, `CMD ["server.ts"]`.

To build an image locally from a checkout (passing `MAILWOMAN_VERSION` to pin a release, or omitting it
for `latest`):

```sh
docker build --build-arg MAILWOMAN_VERSION=13.0.0 -t mailwoman:13.0.0 .
docker build --target runtime-distroless --build-arg MAILWOMAN_VERSION=13.0.0 -t mailwoman:13.0.0-distroless .
```

## First run — parse works with no data

```sh
docker run --rm -p 9895:9895 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  ghcr.io/sister-software/mailwoman:latest

curl -s -X POST localhost:9895/parse \
  -H 'content-type: application/json' \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

The parser needs only the included weights, so it answers immediately. A gazetteer is required for geocoding.
Until one is mounted, `/geocode` and `/batch` return a `503` (`{"error":"geocoder not
available", ...}`) instead of crashing. Address parsing always works, and mounting data enables geocoding.

## Full geocoding — mount the gazetteer read-only

Point `/data` at a mailwoman data root (a `wof/candidate.db` plus optional per-state extracts):

```sh
docker run --rm -p 9895:9895 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -v /path/to/mailwoman-data:/data:ro \
  -e MAILWOMAN_CANDIDATE_DB=/data/wof/candidate.db \
  ghcr.io/sister-software/mailwoman:latest

curl -s -X POST localhost:9895/geocode \
  -H 'content-type: application/json' \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
# → { "lat": 40.74…, "lon": -73.98…, "resolution_tier": "interpolated", … }
```

If you do not have a gazetteer yet, pull the worldwide `places` bundle (~5.1 GB, population-first
ranking) with the same image. The host doesn't need Node or npm for this step:

```sh
mkdir -p mailwoman-data
docker run --rm -v "$(pwd)/mailwoman-data:/data" \
  ghcr.io/sister-software/mailwoman:latest \
  node node_modules/mailwoman/out/cli/main.js data pull places
```

`data pull` writes the file under the container's `$MAILWOMAN_DATA_ROOT` (`/data`, set by the image),
at `/data/wof/candidate.db`. That's the path the read-only mount above expects. This one run needs
the volume **without** `:ro`. Every later `docker run` that only reads the gazetteer keeps `:ro`.

When using the **distroless** tag (`:distroless`), the container runs as UID `65532` (not `1000`) and
uses `/nodejs/bin/node` as its entrypoint, so omit the leading `node` and ensure the host `mailwoman-data`
directory is writable by UID `65532` during `data pull` (and readable by UID `65532` during read-only runs):

```sh
docker run --rm -v "$(pwd)/mailwoman-data:/data" \
  ghcr.io/sister-software/mailwoman:distroless \
  node_modules/mailwoman/out/cli/main.js data pull places
```

### Read-only mounts and Podman healthchecks

The server opens SQLite databases read-only, so `:ro` works. Forward place resolution requires the
**candidate** gazetteer (`MAILWOMAN_CANDIDATE_DB` / `wof/candidate.db`), which is worldwide and ranked
by population. Optional WOF admin databases (`MAILWOMAN_WOF_DB`) supply reverse geocoding and bbox
place browsing when present. Two further issues can affect a mount:

- If `wof/candidate.db` is a **symlink**, set `MAILWOMAN_CANDIDATE_DB` to the real file path inside the
  container (e.g. `/data/wof/candidate-global-1026.db`). A symlink that points at an absolute host
  path is broken inside the container.
- Per-state rooftop extracts (`address-points/…`, `interpolation/…`) use WAL mode. They open read-only
  when their `-wal`/`-shm` sibling files are in the same mount. If a sibling file is missing, the
  address falls back to admin-level or street-level coordinates and the request still succeeds.

Because published images use OCI media types to include multi-arch SLSA provenance and SBOM attestations,
Podman ignores the image-embedded `HEALTHCHECK`. `docker/docker-compose.yml` declares an explicit
`healthcheck:` block for every service. For standalone `podman run`, pass `--health-cmd` explicitly:

```sh
podman run -d --name mailwoman -p 127.0.0.1:9895:9895 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --health-cmd='["node","-e","fetch(\"http://127.0.0.1:9895/health\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]' \
  --health-interval=30s --health-timeout=5s --health-start-period=60s --health-retries=3 \
  ghcr.io/sister-software/mailwoman:latest
```

(On `:distroless`, replace `"node"` with `"/nodejs/bin/node"` in `--health-cmd`.)

## The HTTP API surface (default server)

| Route                                                        | Method    | Needs data | Notes                                                                                |
| ------------------------------------------------------------ | --------- | ---------- | ------------------------------------------------------------------------------------ |
| `/parse`                                                     | GET, POST | no         | weights-only                                                                         |
| `/parse/batch`                                               | POST      | no         | weights-only batch parse with per-row error isolation                                |
| `/geocode`                                                   | POST      | yes        | `503` when no gazetteer                                                              |
| `/batch`                                                     | POST      | yes        | per-row error isolation; `503` when no gazetteer                                     |
| `/reverse`                                                   | GET, POST | yes        | reverse geocode; `503` when no admin DB with `place_bbox` is mounted                 |
| `/format`                                                    | POST      | no         | always available                                                                     |
| `/health`                                                    | GET       | no         | the HEALTHCHECK target                                                               |
| `/metrics`                                                   | GET       | no         | in-process latency and tier snapshot                                                 |
| `/openapi.json`                                              | GET       | no         | emitted OpenAPI 3.1 document                                                         |
| `/`, `/conformance`, `/api`                                  | GET       | no         | OGC API Common Part 1 landing page, conformance, and OpenAPI                         |
| `/collections`, `/collections/{collectionId}`                | GET       | no         | OGC API Common Part 2 collection metadata (`items` is disabled in the default image) |
| `/search`                                                    | GET       | yes        | OGC API Search (`503` when no gazetteer)                                             |
| `/dggs`, `/dggs/{dggrsId}`, `/dggs/{dggrsId}/zones/{zoneId}` | GET       | no         | OGC API - DGGS Part 1 discrete global grid routes                                    |

The container defaults to binding `::` (dual-stack IPv6 and IPv4) on port **9895**. Remap it with `-p <host>:9895`, or override the in-container listener with environment variables:

| Variable         | Default | Precedence                              | Notes                                                                      |
| ---------------- | ------- | --------------------------------------- | -------------------------------------------------------------------------- |
| `MAILWOMAN_PORT` | `9895`  | `MAILWOMAN_PORT` → `PORT` → `9895`      | Integer TCP port (`1`–`65535`). Blank values fall through to the next.     |
| `PORT`           | `9895`  | Fallback when `MAILWOMAN_PORT` is unset | Standard platform port variable (Docker, TrueNAS Apps, Render, Fly.io).    |
| `MAILWOMAN_HOST` | `::`    | `MAILWOMAN_HOST` → `HOST` → `::`        | Bind interface. Set `0.0.0.0` on kernels with IPv6 disabled.               |
| `HOST`           | `::`    | Fallback when `MAILWOMAN_HOST` is unset | Standard bind host variable. Outer brackets on IPv6 literals are stripped. |

The image's built-in `HEALTHCHECK` reads `MAILWOMAN_PORT` / `PORT` and `MAILWOMAN_HOST` / `HOST` with the same precedence and probes both `127.0.0.1` and `[::1]` when bound to `::`.

## Drop-in servers (alternative commands)

The same image includes the drop-in replacement servers. Override the command to run one. Each server
uses its own port. The image's default `HEALTHCHECK` targets `/health` on the unified server port (`9895` by default), so override or disable it
when you change the command. The [`docker-compose.yml`](./docker-compose.yml) does this for each
service. (When using `:distroless`, omit the leading `node` because `/nodejs/bin/node` is the entrypoint.)

```sh
# Nominatim-compatible — GET /search /reverse /lookup /status  (port 8080)
docker run --rm -p 8080:8080 -v /path/to/data:/data:ro \
  -e MAILWOMAN_CANDIDATE_DB=/data/wof/candidate.db \
  ghcr.io/sister-software/mailwoman:latest \
  node node_modules/@mailwoman/nominatim/out/cli/main.js serve

# Photon-compatible autocomplete — GET /api /reverse  (port 2322)
docker run --rm -p 2322:2322 -v /path/to/data:/data:ro \
  -e MAILWOMAN_CANDIDATE_DB=/data/wof/candidate.db \
  ghcr.io/sister-software/mailwoman:latest \
  node node_modules/@mailwoman/photon/out/cli/main.js serve

# libpostal-compatible — /parse /expand  (port 8081, no data needed)
docker run --rm -p 8081:8081 \
  ghcr.io/sister-software/mailwoman:latest \
  node node_modules/@mailwoman/libpostal/out/cli/main.js serve
```

Or bring the whole set up with compose:

```sh
MAILWOMAN_DATA_HOST=/path/to/mailwoman-data docker compose -f docker/docker-compose.yml up mailwoman
```

## Supply-chain verification and air-gap mirroring

Published indexes and per-platform digests are signed with Cosign keyless OIDC and include BuildKit SLSA
provenance (`mode=max`), inline SPDX SBOM attestations, signed CycloneDX SBOM attestations
(`https://cyclonedx.org/bom`), and signed CycloneDX 1.6 VEX attestations (`https://cyclonedx.org/vex`).
Base-image digests in `Dockerfile` are refreshed weekly through Dependabot (`package-ecosystem: "docker"`),
and `.github/workflows/container-security.yml` scans `:latest` and `:distroless` weekly with Trivy.

Verify signatures, CycloneDX SBOM, and CycloneDX VEX attestations by digest:

```sh
cosign verify \
  --certificate-identity-regexp "^https://github\.com/sister-software/mailwoman/\.github/workflows/docker-publish\.yml@" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  ghcr.io/sister-software/mailwoman@sha256:<digest>

cosign verify-attestation \
  --type https://cyclonedx.org/bom \
  --certificate-identity-regexp "^https://github\.com/sister-software/mailwoman/\.github/workflows/docker-publish\.yml@" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  ghcr.io/sister-software/mailwoman@sha256:<digest>

cosign verify-attestation \
  --type https://cyclonedx.org/vex \
  --certificate-identity-regexp "^https://github\.com/sister-software/mailwoman/\.github/workflows/docker-publish\.yml@" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  ghcr.io/sister-software/mailwoman@sha256:<digest>
```

Preserve all multi-arch manifests, Cosign signatures, and OCI referrer attestations when mirroring to an
internal or air-gapped registry:

```sh
oras copy --recursive \
  ghcr.io/sister-software/mailwoman@sha256:<digest> \
  registry.internal.example/mailwoman@sha256:<digest>

# Or with Skopeo for multi-arch + signatures:
skopeo copy --all --preserve-digests \
  docker://ghcr.io/sister-software/mailwoman@sha256:<digest> \
  docker://registry.internal.example/mailwoman:<version>
```

## Resource baselines and SGCI hardening metadata

Both variants declare OCI resource baseline labels matching the Secure Government Container Initiative
(`container.gov.de`) hardening checklist:

| Label                                                 | Declared value | Observed baseline (`13.1.0-distroless`, Podman `linux/amd64`)                                                   |
| ----------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------- |
| `org.opencontainers.image.resource.cpu`               | `1000m`        | ~`1.24` vCPU cold-start burst (~2 s), near-zero idle, single-request parse < 1 vCPU                             |
| `org.opencontainers.image.resource.memory`            | `1Gi`          | `463.4 MB` live server RSS (`509 MiB` peak) parse-only with neural weights, plus headroom for SQLite page cache |
| `org.opencontainers.image.resource.ephemeral-storage` | `128Mi`        | Transient `/tmp` tmpfs usage only for Node.js and SQLite scratch under `--read-only`, with no writes elsewhere  |

All application files under `/app` and `/data` are built world-readable (`0755` directories, `0644` files)
so either variant starts under arbitrary non-root UIDs in group `0` (for example OpenShift's
`--user 1000620000:0` or rootless Podman's `--user 49999:0`, which stays inside the default 65,536-entry
`/etc/subuid` range):

```sh
docker run --rm -p 9895:9895 \
  --user 1000620000:0 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  ghcr.io/sister-software/mailwoman:distroless
```

To verify SGCI (`container.gov.de`) prerequisites locally before a release, run:

```sh
yarn mwops release smoke-container --vex-only
yarn mwops release smoke-container --json
```

`docker/vex/` documents the CycloneDX 1.6 VEX triage policy and `container.gov.de` license-scope notes.

## Image facts

- Both variants publish for `linux/amd64` and `linux/arm64` using `@mailwoman/neural`'s Rust N-API addons
  and embedded WebAssembly SIMD fallback (no `onnxruntime-node` or `libgomp1` required).
- The default slim variant runs as UID `1000` (`node`); the opt-in distroless variant runs as UID `65532` (`nonroot`).
- Both variants run without errors under `--read-only --tmpfs /tmp --cap-drop ALL --network none` (parse-only),
  under arbitrary non-root UIDs in group `0`, or with `/data:ro`.
- The weights (`@mailwoman/neural-weights-en-us`) are included in the image, and the gazetteer is mounted as a volume.
