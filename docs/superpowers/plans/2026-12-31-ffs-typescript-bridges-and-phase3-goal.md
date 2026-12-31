# Goal: TypeScript-first `mailwoman/ffs`, 3D bridge approaches (`#4240` + `#4157`), and Phases 3 through 5

Reference specification: `docs/superpowers/specs/2026-12-30-earth-3d-buildings-and-landmarks-design.md`

Repositories in scope:

- `/Users/teffen/Projects/ffs` (`mailwoman/ffs`, private authoring repository)
- `/Users/teffen/Projects/mailwoman` (`sister-software/mailwoman`, monorepo runtime and styles)

Linked issues:

- `#4240` — National bridge-deck elevation pipeline (`MWBR1`), `CompactBridgesLayer`, approach-ramp handoff, and turn-by-turn runtime height sampler
- `#4157` — Roads and transitions choreography timeline (`LookConfig` pitch-accordion and asphalt transitions)

## Objective

First minimize Python in `mailwoman/ffs` to the bare minimum required inside Blender (`bpy` scene scripts only), migrating build orchestration, schema validation, R2 blob sync, R2 publishing, manifest compilation, and tests to Mailwoman's TypeScript stack (`yarn`, Node 24+, TypeScript, `zod`, `vitest`, `oxfmt`, `oxlint`). Then execute the 3D bridge approach-ramp and turn-by-turn height foundation (`#4240` + `#4157`), followed by Phase 3 organic sculptures and manifest sync automation, and Phases 4 through 5 (multi-part NYC museums and second suspension bridge).

## Execution sequence

### Milestone 1: Minimize Python in `mailwoman/ffs` (TypeScript-first orchestration)

1. Establish the TypeScript toolchain in `/Users/teffen/Projects/ffs` matching the `mailwoman` monorepo conventions (`package.json`, `tsconfig.json`, `oxfmt`, `oxlint`, `vitest`, `zod`, `cf` CLI / R2 upload support). Keep `uv`, `ruff`, `mypy`, and `bandit` scoped strictly to the minimal embedded-Blender Python files.
2. Replace `tools/build.py`, `tools/blobs.py`, `tools/publish.py`, and `tests/test_authoring.py` with TypeScript modules (`tools/build.ts`, `tools/blobs.ts`, `tools/publish.ts`, `tools/schema.ts`, and `tests/authoring.test.ts`):
   - Validate every per-landmark `structures/**/landmark.json` with a strict `zod` schema (enforcing `id`, `anchor`, `yaw`, `depictedWorkRights`, `inputs[]` attribution, `deckProfile` on bridges, and `lodSpecs`).
   - Run headless Blender (`--background --factory-startup --python-exit-code 1 --python <build.py>`) from TypeScript, pack or verify GLB v2 binaries with `Teffen Ellis` `asset.copyright`, compute SHA-256 digests, write gzipped R2 staging, and emit compiled `landmarks-manifest.json` and `ATTRIBUTIONS.json`.
   - Use the `cf` CLI (`cf r2 objects put` / `get`) or R2 S3 credentials in `tools/blobs.ts` and `tools/publish.ts` without requiring `.env` in git or GitHub LFS.
   - Port the three real headless Blender tests (Washington Square Arch open void + copyright, Brooklyn Bridge `+1 m` socket shift within `1 mm`, missing-socket failure with artist `.blend` SHA-256 unchanged) plus schema/manifest tests into `vitest`.
3. Retain Python only where Blender requires `bpy`:
   - `tools/blender/common.py` (metric scene reset, primitives, socket loader, 8-azimuth Workbench camera rig, native GLB v2 exporter).
   - `structures/**/build.py` (declarative per-landmark geometry generators).
4. Update `.github/workflows/ci.yml` in `mailwoman/ffs` to run TypeScript (`yarn oxfmt --check`, `yarn oxlint`, `yarn tsc --noEmit`, `yarn vitest run`) alongside minimal Python checks (`uv run ruff check`, `uv run ruff format --check`, `uv run mypy`, `uv run bandit -c pyproject.toml -r tools/blender structures`).
5. Verify both pilots build identically from TypeScript (`yarn build --all`) and pass every check with exit `0`.

### Milestone 2: 3D bridge approaches, ramp handoff, and turn-by-turn height (`#4240` + `#4157`)

1. Complete `#4157` transition choreography plumbing in `@mailwoman/cartographer` and `@mailwoman/earth` so `LookConfig.transitions.pitch.buildingAccordion`, road asphalt colors, and custom WebGL2 layers (`CompactBuildingsLayer`, `LandmarksLayer`, future `CompactBridgesLayer`) update in place without detaching WebGL2 layers.
2. Coordinate `deckProfile` in `packages/structures/lib/landmarks.ts` and `landmarks.json` so bespoke bridges publish centerline `(lon, lat, elevationM)` control points (Brooklyn Bridge: `25.5 m` at anchorages to `41.1 m` at midspan).
3. Implement `#4240` Phase 0 through Phase 3 bridge elevation pipeline (`MWBR1` unclipped z14 tiles in `hrt`, tile-worker route, and `CompactBridgesLayer` WebGL2 renderer in `@mailwoman/earth`):
   - Skip emitting `MWBR1` deck ribbons inside loaded landmark `suppressBridgeCorridor` polygons while raising connecting approach ramps (`FDR Drive`, `Park Row`, `Tillary Street`, `BQE`) smoothly up to each landmark anchorage height (`25.5 m` for Brooklyn Bridge).
   - Suppress residual `roads_labels_trails` text strings inside loaded bridge corridors without hiding surface trail labels outside the corridor.
   - Expose a deterministic runtime height sampler (`sampleBridgeElevationM(lon, lat, osmWayID | layer)`) combining `CompactBridgesLayer` splines and loaded landmark `deckProfile` tables multiplied by `pitchAccordionFactor`, ready for future turn-by-turn route ribbons, turn chevrons, and vehicle pucks.
4. Verify Brooklyn Bridge approaches, Manhattan Bridge, and a multi-level urban highway interchange in the live Earth preview across pitched, water-level, and `0°` top-down views (`0` console errors).

### Milestone 3: Phase 3 organic sculptures and `ffs` release automation

1. Complete rights and `depictedWorkRights` verification for **Statue of Liberty** (US NPS public domain) and **Christ the Redeemer** (resolve `br-rio-corcovado-reference` and Archdiocese commercial-likeness posture before any commercial publication).
2. Author Statue of Liberty (pedestal + copper statue + Fort Wood seating on Liberty Island) in `mailwoman/ffs`, validate 8-azimuth renders and GLB v2 LODs, and publish via `ffs` `tools/publish.ts`.
3. Add a `mailwoman/ffs` release command that builds changed landmarks, uploads immutable gzipped GLB v2 LODs to `mailwoman-tiles` EU, verifies `HTTP 200` on `tiles.mailwoman.post`, and generates a deterministic `landmarks.json` update patch for `sister-software/mailwoman`.
4. Verify Liberty Island (and Christ the Redeemer once rights clear, including terrain-elevation seating across `z12..z16`) in the live Earth preview (`0` console errors).

### Milestone 4: Phases 4 and 5 (NYC multi-part museums and bridge generator reuse)

1. Author multi-part landmark models for **The Metropolitan Museum of Art** (`40.7794, -73.9632`) and **American Museum of Natural History** (`40.7813, -73.9740`) in `mailwoman/ffs` (or evaluate municipal LoD2 via `CityModelsLayer` if `us-nyc-3d-building-model` clears license review).
2. Reuse the suspension-bridge generator pattern on a second major crossing (such as Manhattan Bridge or Golden Gate Bridge) to prove generator reuse, `deckProfile` ramp integration, and per-asset authoring cost.
3. Verify all added landmarks in live Earth preview across pitched, top-down, horizon-mist, and 404-fallback views (`0` console errors).

## Stop conditions

Stop and report to the operator if any of the following occurs:

- A source license or `depictedWorkRights` review (especially Christ the Redeemer or NYC municipal 3D data) is ambiguous or unverified.
- Any required external dataset (USGS 3DEP EPT, FHWA NBI, or OSM PBF extract for `#4240`) is unavailable or exceeds local disk/network limits.
- Any test, typecheck, formatter, linter, Bandit scan, or Vale check fails after resolving direct errors.
- Do not make `mailwoman/ffs` public or publish production R2 objects for unreviewed assets without explicit operator approval.

## Verification checklist before completion

- `mailwoman/ffs`: `yarn oxfmt --check`, `yarn oxlint`, `yarn tsc --noEmit`, `yarn vitest run`, `uv run ruff check`, `uv run ruff format --check`, `uv run mypy`, and `uv run bandit -c pyproject.toml -r tools/blender structures` all exit `0` with `0` errors and `0` warnings.
- `mailwoman`: `yarn compile`, `yarn vitest run packages/structures packages/cartographer packages/tile-worker packages/earth`, `yarn oxfmt --check`, `yarn oxlint`, `node config/vale/lint-prose.ts -s code`, `node config/vale/lint-prose.ts -s docs`, and `yarn workspace @mailwoman/earth build` all exit `0`.
- Live Earth preview on `http://localhost:7771/`: `0` console errors and inspected host-verified screenshots for Brooklyn Bridge approach ramps, Statue of Liberty, and Phase 4 through 5 landmarks.
