# Clean-Room Specification Audit: South Korea 3D Spatial Grid (`TTA 2026-0684`)

**Issue:** `#3871`
**Date:** `2026-12-11`
**Outcome:** Blocked on closed normative encoding specification. Clean-room codec implementation (`packages/spatial/lib/kr-grid3d.ts`) stays deferred pending an open specification receipt and reference test vectors.

## Scope of Audit

This audit inspected public web resources for four documents and one consortium portal cited in issue `#3871`:

1. 3D Grid Research Consortium (`입체격자연구단`) portal and SDK download portal (`https://www.cmworld.co.kr/cube`, `https://www.cmworld.co.kr/cube/about_concept.html`, `https://www.cmworld.co.kr/cube/sdk/index.html`, and `https://www.cmworld.co.kr/cube/downloads.html`).
2. Telecommunications Technology Association (TTA) project `2026-0684` (_3차원 공간정보 기반 입체격자체계 - 제1부: 참조모델_ / 3D Spatial Information-Based Volumetric Grid System — Part 1: Reference Model, Project Group `PG409`).
3. TTA technical reports `TTAR-10.0128` (_3차원 격자체계 개념 및 프레임워크_, 2020) and `TTAR-10.0127` (_2차원 공간정보 기반 3차원 격자 매핑 절차 및 방법_, 2020).
4. Korean Industrial Standard `KS X ISO 19170-1` (May 2024 adoption of `ISO 19170-1:2021`).

No login check, registration form, paywall, or click-through license barrier was bypassed during this audit, and zero SDK source code was downloaded or copied.

## Observed Access Boundaries and License Terms

| Source                               | Exact URL Inspected                                 | Access Status (Observed `2026-12-11`)                                                                                          | License Terms Observed                                        | Normative Encoding Spec Available Publicly?                                                                                                                                              |
| ------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3D Grid Research Consortium homepage | `https://www.cmworld.co.kr/cube`                    | Public HTTP `200`                                                                                                              | No open-source license declared on page                       | No. Conceptual overview only (octree 8-way subdivision, `(x, y, z, t)` voxel, HCMI Map).                                                                                                 |
| Consortium concept page              | `https://www.cmworld.co.kr/cube/about_concept.html` | Public HTTP `200`                                                                                                              | No open-source license declared on page                       | No. Conceptual diagrams comparing 2D quadtree vs 3D octree and pixel vs voxel.                                                                                                           |
| Consortium SDK downloads             | `https://www.cmworld.co.kr/cube/downloads.html`     | Requires account login via auth redirect (`data-login="login.html"`) and `page_auth_guard.js`                                  | None publicly published without account login                 | No. Client libraries, DataCube Server, Voxelizer, 3D Voxel Operator, and format specification PDFs require account login.                                                                |
| Consortium SDK overview              | `https://www.cmworld.co.kr/cube/sdk/index.html`     | Requires account login via auth redirect (`data-login="../login.html"`) and `page_auth_guard.js`                               | None publicly published without account login                 | No. Page copy mentions an origin `(-90, -180, 0)` and a 36-degree level-0 tile without publishing vertical step size, signed negative-altitude rules, voxel ID grammar, or test vectors. |
| `TTA 2026-0684` (`PG409`)            | `https://committee.tta.or.kr`                       | Public committee status record confirms consultation completed `2026-10-19`. Draft PDF/HWP requires TTA committee member login | TTA standard committee distribution terms (member-only draft) | No. Part 1 covers the Reference Model (`참조모델`), and the draft text isn't publicly downloadable without committee login.                                                              |
| `TTAR-10.0128` & `TTAR-10.0127`      | `https://committee.tta.or.kr`                       | Public catalog metadata confirms 2020 technical reports on 3D grid concepts and 2D-to-3D mapping                               | TTA technical report terms                                    | No. Neither report publishes the `TTA 2026-0684` voxel ID grammar or reference test vectors.                                                                                             |
| `KS X ISO 19170-1`                   | ISO/TC 211 & Korean Industrial Standard catalog     | Adopted May 2024 as Korean counterpart to `ISO 19170-1:2021`                                                                   | ISO / KS standard copyright                                   | No. Part 1 defines the 2D core DGGS reference architecture and Equal Area Earth Reference System. 3D volumetric `ISO 19170-2` and `ISO 19170-3` remain preliminary work items.           |

## Observed Technical Parameters and Missing Specification Elements

Public pages from the 3D Grid Research Consortium (`18` institutions led by Anyang University Industry-Academic Cooperation Foundation, research period `2025.04` to `2029.06`) and issue `#3871` establish the high-level architecture:

- **Subdivision topology:** Octree-based 8-way hierarchical volumetric subdivision (`2 × 2 × 2` children per zoom increment) spanning airspace, ground, and indoor/underground space.
- **Reported origin hint:** The consortium SDK overview notes a global absolute index anchored at `(-90, -180, 0)` with a level-0 horizontal tile span of `36` degrees (consistent with a 10 × 5 equirectangular root grid covering `[-180°, +180°]` by `[-90°, +90°]`, matching V-World tile pyramids).
- **Target zoom regimes:**
  - Zoom `10–15`: airspace and urban air mobility (UAM corridors, e.g., Gimpo Airport `V3` to Goyang KINTEX `V5`).
  - Zoom `16–19`: ground-level autonomous navigation (3D HD road occupancy models, e.g., Goyang autonomous driving test route).
  - Zoom `20–22`: indoor and underground navigation (LiDAR/SLAM occupancy maps for indoor robots, e.g., KINTEX Exhibition Hall 10).
- **Domestic spatial-data export boundary:** Pure arithmetic coordinate-to-voxel encoding requires zero Korean domestic coordinate databases and keeps Mailwoman compliant with `도로명주소법 제25조 제10항`.

The following normative details are **unknown** from public unrestricted sources and cannot be fabricated:

1. **Canonical voxel ID grammar:** Whether serialized IDs use slash-delimited components (`z/f/x/y`), Morton/Z-order bit-interleaved 64-bit integers, base-32/hex strings, or a composite prefix, and what canonical spelling rules apply to leading zeros and negative vertical indices.
2. **Vertical axis datum and step formula:** Exact reference vertical extent at zoom `0` (in meters), vertical datum (WGS 84 ellipsoidal height vs EGM96/KNGeoid orthometric height), and floor/ceiling rounding rules for underground negative elevations.
3. **Exact horizontal projection and edge clamping:** Whether latitude uses equirectangular (`36° / 2^z`) or Web Mercator projection, and how poles (`±90°`) and the antimeridian (`±180°`) clamp into valid cell indices.
4. **Reference test vectors:** Verified `(latitude, longitude, altitudeM, zoom) <-> voxelID` round-trip pairs across zoom `10–15`, `16–19`, and `20–22` (including negative underground altitude) from an authoritative public specification.

## Decision and Unblock Criteria

Because `TTA 2026-0684` and the consortium SDK documentation lack an openly published normative bit/string encoding specification and open license terms, implementing `packages/spatial/lib/kr-grid3d.ts` now would require guessing unverified formulas. This change therefore:

1. Ships the shared pure-math `SpatialGridCodec` contract in `packages/spatial/lib/grid.ts` unifying Mailwoman's verified pure-math codecs (`h3`, `open-location-code`, `digipin`, and `spatial-id`).
2. Ships the opt-in `--serve-dggs` / `serveDGGS: true` read-only OGC API - DGGS Part 1 bridge in `packages/ogc/lib/dggs/` exposing `h3`, `spatial-id-v1.2`, `plus-codes`, and `digipin`, with an explicit documented status note for `kr-grid3d-tta-2026-0684`.
3. Keeps `packages/spatial/lib/kr-grid3d.ts`, `kr-grid3d:<id>` recognition in `@mailwoman/recognizer/spatial`, and `"kr_grid3d"` routing in `point-query.ts` deferred until an open specification receipt lands.

To unblock `packages/spatial/lib/kr-grid3d.ts`, obtain and attach to issue `#3871`:

1. A publicly distributable normative encoding specification (published TTA standard text or open-licensed format specification) defining the horizontal projection, vertical step formula, vertical datum, and canonical voxel ID grammar for `tta-2026-0684`.
2. Explicit permission or an open-source/public-standard license confirming clean-room implementation is permitted.
3. At least one reference test vector per zoom regime (`10–15`, `16–19`, `20–22`, including at least one negative underground altitude) verified against the specification.
