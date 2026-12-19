# OGC CITE TEAM Engine Conformance Receipt — `ets-ogcapi-features10` (v13.0.0)

**Date:** 2026-12-18  
**Server under test:** `mailwoman@13.0.0` (`mailwoman serve --cpus 1 --host 127.0.0.1 --port 8195 --serve-items`, checkout `main` at `3afdfc5ca6`)  
**OGC TEAM Engine image:** `docker.io/ogccite/ets-ogcapi-features10:1.9-teamengine-6.0.0-RC2`  
**Verified image digest:** `docker.io/ogccite/ets-ogcapi-features10@sha256:a1c1345acff1f671a6ca6aefc36a85551c855223973aff3d40c4e75611c7e55e`  
**Runner:** `yarn mwops release ogc-ets` (Podman host run against live WOF + candidate data root, plus fixture-backed CI verification)

## Measured Conformance Result (Observed)

| Metric      | Local full data root (`1.9`) | Local CI fixture (`1.9`, `--fixture`) | OGC-hosted `cite.ogc.org/te2/` (`1.8`, `s0001`) | OGC-hosted `cite.ogc.org/teamengine/` (`1.6`, `s0001`) |
| ----------- | ---------------------------: | ------------------------------------: | ----------------------------------------------: | -----------------------------------------------------: |
| Total tests |                          211 |                                   211 |                                             211 |                                                    211 |
| Passed      |                          165 |                                   160 |                                             165 |                                                    163 |
| Failed      |                        **0** |                                 **0** |                                           **0** |                                                      2 |
| Skipped     |                           46 |                                    51 |                                              46 |                                                     46 |

- **OGC-hosted `1.8` run (`2026-12-19T22:35:22Z` – `22:35:32Z`, `9.76 s`):** Suite `OGC_OGC API - Features_1.0_1.8` (`ets-ogcapi-features-1.0-1.8`), session `s0001`, subject `https://ogc.mailwoman.post/` (`mailwoman serve --serve-items --base-url https://ogc.mailwoman.post`, all 8 collections). Passed `165 / 165` executed tests (`0` failures, `46` skips).
- **OGC-hosted `1.6` run (`2026-12-19T18:55Z`):** Suite `ets-ogcapi-features-1.0-1.6`, session `s0001`, subject `https://ogc.mailwoman.post/`. Both failures (`POINT (-179.26 66.96)` in `postcodes` and `POINT (-179.112862 66.316486)` in `places` inside antimeridian bbox `177.0,65.0,-177.0,70.0`) are false positives from upstream `opengeospatial/ets-ogcapi-features10#247`, fixed in PR `#253` (commit `b736185d63`, released in `1.7`+ and verified in the `1.8` and `1.9` runs above).

### Complete accounting of all 46 skipped tests

1. **25 tests — OGC API Features Part 2 (CRS) conformance class not declared:** Mailwoman declares Part 1 Core (`CRS84`) only, so `verifyConformanceClass` skips the Part 2 CRS suite (`Conformance class CRS is not supported by the test instance.`).
2. **18 tests — Optional `numberMatched` property omitted:** OGC API Features Part 1 Core Requirement `/req/core/fc-numberMatched` makes `numberMatched` optional. Mailwoman omits it on paginated `/collections/places/items` and `/collections/postcodes/items` responses.
3. **3 tests — Empty polar bounding boxes:** Queries over `[-180, 85, 180, 90]` and `[-180, -90, 180, -85]` return zero features, so per-feature property assertions are skipped by TestNG.

## Scope of Official OGC CITE Suites vs Contract Tests

Verified against Docker Hub (`ogccite`) and GitHub (`opengeospatial`) on 2026-12-18:

- **OGC API Common Part 1 & OGC API Features Part 1 Core:** Covered directly by `ets-ogcapi-features10:1.9-teamengine-6.0.0-RC2` (landing page, conformance, OpenAPI 3.0, JSON/GeoJSON, HTML, collections, items, `limit`, `bbox`).
- **OGC API Common Part 2 & OGC API - DGGS Part 1:** No published `ets-ogcapi-common10` or `ets-ogcapi-dggs10` CITE container exists yet. Both surfaces are verified by automated schema and HTTP contract tests in `packages/api/lib/ogc/` (66 passing tests across `routes.test.ts`, `dggs/routes.test.ts`, `building-block.test.ts`, `collections.test.ts`, `projection.test.ts`, and `refusal.test.ts`).

## OGC Implementations Directory Submission Package (Draft — Awaits Operator Submission)

- **Product name:** Mailwoman
- **Organization:** Sister Software
- **Version:** `13.0.0`
- **Homepage / documentation:** `https://mailwoman.post` / `https://mailwoman.post/start`
- **Source repository:** `https://github.com/sister-software/mailwoman`
- **License:** `AGPL-3.0-only OR LicenseRef-Commercial`
- **Declared conformance classes (Features Part 1 Core + Common Part 1):**
  - `http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core`
  - `http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/oas30`
  - `http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/html`
  - `http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson`
  - `http://www.opengis.net/spec/ogcapi-common-1/1.0/conf/core`
  - `http://www.opengis.net/spec/ogcapi-common-2/1.0/conf/collections`
  - `https://www.opengis.net/spec/ogcapi-dggs-1/1.0/conf/core`
  - `https://www.opengis.net/spec/ogcapi-dggs-1/1.0/conf/root-dggs`
- **OGC Building Block identifier:** `post.mailwoman.ogc.address-search` (`packages/api/lib/ogc/building-block.ts`)
- **Reproduction command:** `yarn compile && yarn mwops release ogc-ets --fixture` (or without `--fixture` against a full local data root).
