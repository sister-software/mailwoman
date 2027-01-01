# Goal: Layered Platform, License Ramp, and Slot-Based Map Composition (`license`, `registry`, `sdk`, `core`, `cartographer`, `earth`)

Repository in scope:

- `/Users/teffen/Projects/mailwoman` (`sister-software/mailwoman`)

Related open issues:

- `#1169`: Adaptive sparse tile pyramids, filled-tile bypass, and incremental planet builds
- `#1463`: Switch `hrt land-texture` to lossless WebP and damp urban canopy speckles
- `#1464`: Redesign Earth camera, atmosphere, weather, and lighting-coupled look controls

## Context and Objective

Four structural pressures across the monorepo converge in the same dependency chain, so sequencing them in one ordered goal avoids duplicate rewrites:

1. **Disconnected licensing models**: `packages/license` has a typed 10-operation capability ramp and decision tree for third-party datasets, while workspace licensing lives in `packages/core/lib/repo/workspace-license-policy.ts` as a flat three-bucket path map (`CORE_DUAL`, `Apache-2.0`, `MIT`) disconnected from `packages/license` and from `packages/core/lib/layers/publication.ts`.
2. **Overloaded `@mailwoman/core` and missing platform boundary**: `@mailwoman/core` (`AGPL-3.0-only OR LicenseRef-Commercial`, `134` export entries, `28` runtime dependencies, missing `"sideEffects": false`) mixes browser-safe primitives, HTTP wire types, pure geocoding interfaces, Node filesystem/archive/scraper tooling, and monorepo-only scripts. Browser and edge packages inherit `28` dependencies, `@mailwoman/maplibre-geocoder` (`Apache-2.0`) duplicates `887` lines of wire types and locale helpers, and transitive Node imports lack a firewall across browser/edge workspaces (for example, `packages/react` stories currently import `@mailwoman/core/utils/sleep`, which pulls `node:timers/promises`).
3. **Standards registry licensing and attribution**: `@mailwoman/registry` (`0` runtime dependencies, open/public data) is an ideal `Apache-2.0` + `NOTICE` standards library, and currently omits World Bank `CC-BY-4.0` attribution in `packages/registry/README*.md`, root `THIRD_PARTY_NOTICES.md`, and `docs/THIRD_PARTY_NOTICES.md`.
4. **Protomaps-era map composition debt**: `LayerSpecificationList` and `StyleSpecificationComposer` in `@mailwoman/cartographer` still retain linked-list insertion code, seven hand-wired `maxzoom` clones, post-composition rewriting in `@mailwoman/earth` that diverges from `SceneLookSync`, `45` regex toggle rules, and `14+` unarbitrated runtime MapLibre mutators, even though installed `maplibre-gl@6.23.1` (`global-state`) and `@maplibre/maplibre-gl-style-spec@27.7.0` (`diff()`) support a pure declarative architecture.

### Platform Architecture Principle (VS Code Layers + Conditional Exports)

Borrow VS Code's two-axis runtime separation (`common` vs `browser` vs `worker` vs `node`) paired with Node `package.json` conditional `exports`:

- **Separate packages for runtime and license boundaries**: Put pure `common/` primitives, canonical UI locales, and HTTP wire types in a permissive `MIT` leaf package (`@mailwoman/sdk`, `0` Node builtins, `"sideEffects": false`), keep `@mailwoman/core` free of dead/internal scripts, and stage future Node/acquisition extraction (`@mailwoman/platform-node`) in a dedicated follow-up goal once the firewall and leaf contracts are live.
- **Conditional `exports` (`"workerd"`, `"browser"`, `"node"`, `"default"`) only for true dual-target adapters**: Use conditional exports where one interface has distinct per-runtime implementations (`#license/docs-site`, `@mailwoman/neural/onnx-runner`, or platform shims), rather than hiding heavy Node-only dependencies inside a browser package's `package.json`.
- **Executable enforcement**: Pair a `dependency-cruiser.config.mjs` rule (forbidding direct `node:*` AND Node-only `@mailwoman/core/{fs,env,module,scripting,repo,data-root,paths,utils/sleep,utils/system,utils/events,crypto/hash}` imports from browser/edge workspaces, including `*.stories.tsx`) with browser/edge entry rows in `lib/repo-health/checks/bundle-graph.ts`.

## Execution sequence

### Milestone 0: Immediate hygiene, Node-leak fix, and attribution patches

1. Fix the live Node builtin leak in `packages/react/lib/runtime/useReleaseRuntime.stories.tsx` (replace `@mailwoman/core/utils/sleep` with a Web-safe timer).
2. Prune dead exports and relocate internal scripts out of `packages/core/tools/`:
   - Remove dead `./cloudflare` and `./html/trust-policies` from `packages/core/package.json` (plus `packages/core/lib/html/trust-policies.test.ts` and the doc reference in `packages/core/lib/html/text.ts`).
   - Relocate `packages/core/tools/coarse-placer/*` to `packages/mailwoman/tools/coarse-placer/` (updating the five `packages/mailwoman/cli/commands/placer/*.tsx` imports and `packages/mailwoman/data/PROVENANCE.md`), and relocate `packages/core/tools/build-deflate64-wasm.run.ts` plus `packages/core/tools/license/product-fixtures.run.ts` to `packages/mailwoman/tools/` or `packages/license/tools/`. Leave `generate-language-types.ts` untouched here so Milestone 1.3 retires it and deletes `"./tools/*"` / `"tools/**/*.ts"` / `packages/core/tools` in one pass.
3. Add path-aware SPDX license resolution to `spdxHeaderText(syntax, repoRelativePath?)` so registry code generators (`generate.run.ts`, `generate-sections.run.ts`) respect per-workspace license overrides.
4. Fix the World Bank `CC-BY-4.0` attribution omission in `packages/registry/README.md`, all 10 localized `packages/registry/README.*.md` files, root `THIRD_PARTY_NOTICES.md`, and `docs/THIRD_PARTY_NOTICES.md`.

### Milestone 1: Unified `PermissivenessTier` ramp in `@mailwoman/license` and `@mailwoman/registry` `Apache-2.0`

1. Consolidate zero-cycle policy and layer-publication modules out of `@mailwoman/core` into `@mailwoman/license` (preserving `@mailwoman/license`'s acyclic leaf status with zero `@mailwoman/*` dependencies):
   - Move `packages/core/lib/repo/workspace-license-policy.ts` and `packages/core/lib/repo/spdx-header.ts` into `@mailwoman/license/workspace-policy` (zero-dependency leaf free of `zod` so `oxlint.config.ts` imports it without entering core's Vite graph). Update the `lib/repo-health/checks/package-license.ts` diagnostic path.
   - Move `LayerTier` and `packages/core/lib/layers/publication.ts` (`assertTierMatchesLicense`, `refusalsForPublication`, `assertPublishable`) into `@mailwoman/license/publication`, replacing `#values/json` with `JSON.stringify` (already permitted in `packages/license/**/*.ts` at `oxlint.config.ts`) and having `packages/core/lib/layers/schema.ts` import `LayerTier` from `@mailwoman/license/publication`.
   - Keep `@mailwoman/license` locked to `DualCore` (`AGPL-3.0-only OR LicenseRef-Commercial`) in `LOCKED_CORE_WORKSPACE_PREFIXES` and leave `KNOWN_OBLIGATIONS` untouched unless `formal/generated/tables.json` is regenerated in lockstep.
2. Replace the flat path map with a typed `PermissivenessTier` capability lattice in `@mailwoman/license/workspace-policy`:
   - Model all five outbound tiers (`PublicDomain` `CC0-1.0` -> `PermissiveMinimal` `MIT` -> `PermissivePatent` `Apache-2.0` -> `DualCore` `AGPL-3.0-only OR LicenseRef-Commercial` -> `EcosystemCopyleft` `GPL-2.0`) with `TierCapabilities` (`spdx`, `obligations` from `KNOWN_OBLIGATIONS`, `mayDependOnTiers`, `permitsBundlingDataObligations`, `allowedArtifactTiers`) and typed `WorkspaceLicensePolicyEntry` roles (`wire-types`, `primitives`, `standards-registry`, `client-sdk`, `scaffolder`, `core-engine`, `weights`, `tooling`).
   - Update `oxlint.config.ts`, `lib/repo-health/checks/package-license.ts`, `lib/release-kit/pack/verify-tarball.ts`, and `lib/repo-health/checks/duplicate-exported-shape.ts` to evaluate dependencies against `mayDependOnTiers`, and add `NOTICE` presence/packing checks for `PermissivePatent` workspaces that bundle attributed open data.
3. Relicense `@mailwoman/registry` to `Apache-2.0` + `NOTICE`:
   - Register `"packages/registry"` at tier `PermissivePatent` (`Apache-2.0`, role `"standards-registry"`).
   - Update `packages/registry/package.json` (`license`, `files` including `LICENSE` and `NOTICE`), copy `LICENSES/Apache-2.0.txt` to `packages/registry/LICENSE`, add `packages/registry/NOTICE` with World Bank `CC-BY-4.0` + Wikidata/IANA `CC0-1.0` + OurAirports Public Domain notices, and update all three Rust `Cargo.toml` manifests (`registry-core`, `registry-build`, `registry-wasm`).
   - Rewrite `packages/registry/` `.ts` and `.rs` SPDX headers via `spdx-header.run.ts`, update `LICENSING.md`, `packages/registry/docs/data-policy.md`, and `packages/registry/README*.md`, and verify with `package-license`, `spdx-header`, `readme-i18n`, `cargo test -p registry-core`, and packed tarball audit.
   - Consolidate `packages/core/lib/resources/languages*` into `@mailwoman/registry/iso639`, repointing all callers (`core/lib/types/Classification.ts`, `core/lib/tokenization/Span.ts`, `core/lib/resources/libpostal.ts`, `packages/gazetteer`, `packages/dictionaries/data/PROVENANCE.md`) directly without cross-package re-exports (`mailwoman/no-cross-package-reexport`). Retire `packages/core/tools/generate-language-types.ts`, then remove `"./tools/*"` from `packages/core/package.json` `exports`, `"tools/**/*.ts"` from `files`, and `{ "path": "./packages/core/tools" }` from root `tsconfig.json` together so `verify-tarball.ts` sees zero missing export targets.

### Milestone 2: Populate pre-blessed `MIT` `@mailwoman/sdk`, unify UI locales, and enforce VS Code platform boundaries

1. Expand the pre-blessed zero-Node, `"sideEffects": false`, `MIT`-licensed `@mailwoman/sdk` workspace (`packages/sdk`, registered at tier `PermissiveMinimal`, role `"wire-types"`, already listed in `.release-it.json` `workspaces` and blessed on npm):
   - Export pure browser/edge `common/` primitives (`values/json`, `errors/schema`, `async/abort`, `async/memoize`, `locale/display`, `storage/object-byte-source`), canonical `MAILWOMAN_UI_LOCALES` + `MailwomanUILocale` (validated in tests against `@mailwoman/registry` `parseLanguageTag`), and the `30+` HTTP wire types shared across `@mailwoman/api`, `@mailwoman/core`, and `@mailwoman/maplibre-geocoder`.
   - Update `oxlint.config.ts` (`no-restricted-properties` exemption for `packages/sdk/lib/values/json.ts`), `oxlint.plugin.ts`, and `lib/repo-health/checks/bundle-graph.ts` for the relocated `values/json` module.
2. Migrate both internal and published consumers onto `@mailwoman/sdk` in a single pass with compile-time locale exhaustiveness:
   - `@mailwoman/maplibre-geocoder` (`Apache-2.0`, permitted to depend on `MIT` `@mailwoman/sdk` via `mayDependOnTiers`): import primitives, `MAILWOMAN_UI_LOCALES`, and HTTP wire types from `@mailwoman/sdk`, delete the `887` duplicated lines in `lib/internal.ts` and `lib/types.ts`, enforce `Record<MailwomanUILocale, MapLibreGeocoderMessages>`, and remove the `duplicate-exported-shape.ts` cross-license exemption.
   - `@mailwoman/react` (`i18n.tsx`): import `MAILWOMAN_UI_LOCALES` and type `CATALOGS: Record<MailwomanUILocale, MailwomanUIMessages>` directly from `@mailwoman/sdk`.
   - `@mailwoman/codex` (`display-names.test.ts`): assert every `MailwomanUILocale` is covered by `DISPLAY_NAME_LOCALES`.
   - `@mailwoman/api-worker` (direct `@mailwoman/core` removal) and `@mailwoman/hono` (move `@mailwoman/core` to `devDependencies` where no production import remains).
3. Enforce VS Code-style platform boundaries and relocate strictly internal repo modules:
   - Add a `dependency-cruiser.config.mjs` rule forbidding direct `node:*` AND Node-only `@mailwoman/core/{fs,env,module,scripting,repo,data-root,paths,utils/sleep,utils/system,utils/events,crypto/hash}` imports from browser/edge workspaces (`react`, `earth`, `cartographer`, `browser-runtime`, `tile-worker`, `api-worker`, `engine-worker`, `hono`, `sdk`, `registry`), including `*.stories.tsx`.
   - Add browser/edge bundle-graph rows (`@mailwoman/react`, `@mailwoman/sdk`, `@mailwoman/registry`, `@mailwoman/cartographer/base/composition`, `@mailwoman/tile-worker`) to `lib/repo-health/checks/bundle-graph.ts`.
   - Relocate strictly internal monorepo modules (`packages/core/lib/repo/{vale,scope-config,workspaces}.ts` and `state-machine.ts`) into private root `lib/`, updating `vitest.config.ts`, `lib/repo-health/effects/register.ts`, and `lib/repo-health/checks/state-column-writes.ts`. Keep `repo/git.ts`, `repo/release-config.ts` (imported by published `mailwoman`, `dictionaries`, `resolver-wof-sqlite`), and `LibPostalLanguageCode` in `@mailwoman/core` until a future published `@mailwoman/platform-node` goal.

### Milestone 3: Pure `composeEarthStyle()`, `EARTH_SLOTS`, `DERIVED_SOURCES`, and `@protomaps/basemaps` quarantine

1. Define `EARTH_SLOTS` aligned with the exact Z-order of `packages/cartographer/lib/base/layers.ts` (`canvas`, `landcover`, `relief`, `sub-boundaries`, `ocean`, `inland-water`, `over-water-landuse`, `tunnels`, `surface-roads`, `national-borders`, `surface-markings`, `footprints`, `bridges`, `water-outlines`, `non-road-infrastructure`, `bridge-markings`, `structures-3d`, `undersea-labels`, `point-labels`, `overlays`), plus `STANDARD_SLOT_ALIASES` (`bottom -> "tunnels"`, `middle -> "structures-3d"`, `top -> "overlays"`) matching Mapbox Standard slot names. Implement pure `composeEarthStyle()` in `packages/cartographer/lib/base/composition.ts`, stamping `metadata["mailwoman:slot"]` on every band and removing `findIndex` splicing in `layers.ts`.
2. Migrate all callers off `StyleSpecificationComposer` and `LayerSpecificationList`:
   - `packages/earth/lib/runtime/use/map-surface.ts`: pass `UnderseaLabelLayers` via `slots["undersea-labels"]` (preserving `OceanIsobathLabelLayers` before `water_label_ocean`).
   - `packages/cartographer/lib/planetary/style.ts`: construct a plain `StyleSpecification` directly.
   - `packages/cartographer/lib/tiger.ts` and `bdc.ts`: express layer placement via slot declarations instead of `beforeID`/`afterID`.
   - Retire `LayerSpecificationList` (or keep a minimal `@deprecated` compatibility shim with fixed `#headLayer` handling and stripped insertion keys only if external package exports require it).
3. Replace the seven hand-wired `maxzoom` clones (`mailwoman-base-globe`, `mailwoman-base-coarse`, `mailwoman-nature-z11`, `mailwoman-nature-z12`, `hillshade-z4`, `hillshade-z5`, and `terrain`) with one declarative `DERIVED_SOURCES` manifest exported from `@mailwoman/cartographer/base`:
   - Drive source derivation and missing-layer filtering in `composeEarthStyle()` from `DERIVED_SOURCES`.
   - Drive `sourceHasVectorLayer` (`map-surface.ts`) via `parentSourceOf(layer.source)` with zero manual clone whitelists.
   - Drive `packages/earth/lib/scene/terrain/sync.ts` and `Terrain3D.tsx` from `DERIVED_SOURCES.filter((entry) => entry.kind === "dem-lod")` plus `HillshadeTileSetID`, fixing the live bug where `hillshade-z4` and `hillshade-z5` bypass DEM despiking.
4. Extract declarative crossfade factories for `water.ts` and `trees.ts` to remove three-way filter and paint duplication. Move `HillsZ4Layer`, `HillsZ5Layer`, `HillsLayer`, `HillsSlopeLayer`, and `HillsLayerID`/`HillsSlopeLayerID` from `layers.ts` into `terrain.ts`, updating all callers (`Terrain3D.tsx`, `tiger.ts`, `layers.test.ts`) directly without non-barrel re-exports.
5. Quarantine `@protomaps/basemaps` out of `@mailwoman/earth` (`0` bytes bundled):
   - Add `"@mailwoman/registry": "workspace:*"` and `"@mailwoman/sdk": "workspace:*"` to `packages/cartographer/package.json` `dependencies` (both published on npm). Add local `getCountryNameExpression` and `getMultilineNameExpression` helpers in `packages/cartographer/lib/base/i18n.ts` backed by an exhaustive `Record<MailwomanUILocale, ...>` and `@mailwoman/registry` (`getLanguage` `suppressScript` + `getScript`) instead of Protomaps' `language_script_pairs`, and update `labels.ts` and `poi-labels.ts`.
   - Move `MailwomanBaseFlavor` and `MailwomanDarkFlavor` out of `theme.ts` into `standalone-flavors.ts` (updating `layers.test.ts`), remove `export * from "#base/standalone"` from `packages/cartographer/lib/base.ts` (re-exporting `#base/standalone` from `packages/cartographer/lib/index.ts` directly so `README*.md` code blocks and `tile-worker` stay intact), and make `PROTOMAPS_BASEMAP_LANGUAGES` lazy in `standalone.ts`.

### Milestone 4: Canonical road and bike carriageway width table

1. Consolidate the duplicated `5 / 7.5 / 11.5 / 15.5 m` carriageway width tables across `packages/cartographer/lib/base/road-width.ts`, `roads.ts`, and `infrastructure.ts` into one typed definition before asphalt-mode refactoring so road fills, casings, bike lanes, bike buffers, and `paintedRoadWidthMeters()` stay permanently aligned without re-running asphalt verification twice.

### Milestone 5: Compile-time `global-state` asphalt mode, declarative toggle metadata, and bug fixes

1. Move `applyAsphaltModeToLayers` into `@mailwoman/cartographer` as a static compile-time pass inside `composeEarthStyle()` emitting root `state: { asphaltActive: { default: false } }` and `["case", ["global-state", "asphaltActive"], asphaltVal, guideVal]` plus `*-transition` on **data-constant** paint properties only (leaving data-driven zoom expressions such as `bikeLaneOpacity` in `infrastructure.ts` untouched). Keep root `state` keys in Mapbox Standard camelCase conventions (`asphaltActive`, reserving `twilightLabels` for `#1464` plus `lightPreset`, `theme`, `showPlaceLabels`, `showRoadLabels`, `showPointOfInterestLabels`, `showTransitLabels`, and `show3dObjects` for future style state).
2. Simplify `SceneLookSync.tsx` so zoom threshold crossings only invoke `map.setGlobalStateProperty("asphaltActive", sample.active)` (zero layer-array rebuilds and zero diffs on zoom), reserving Look Dev diffs strictly for `SceneLookStore` edits routed through the shared `composeEarthStyle()` builder with active `language`.
3. Verify in the live Earth browser that crossing `15.75z` triggers smooth GPU paint transitions on roads, casings, markings, and pavement labels with zero tile reloads and zero frame stalls.
4. Fix all verified post-asphalt and runtime-mute defects:
   - Skip emitting `--asphalt` overlay layers whenever `layer.maxzoom != null && layer.maxzoom <= overlayMinzoom` (eliminating the dead `roads_major_casing_early--asphalt` layer with `minzoom: 14.75, maxzoom: 12`).
   - Stamp `metadata["mailwoman:toggle"]` and filter-binding group metadata at layer definition time and preserve them across `--bridge`, `--asphalt`, and `--path` clones so `roads_labels_minor--path` and `roads_labels_minor--bridge--path` belong to `road-names` and respond to `Paths & trails` filtering with zero missing-switch warnings.
   - Keep `RUNTIME_OWNED_PAINT_KEYS` additions minimal (excluding `"fill-extrusion-opacity"` plus `FLAT_POWER_LINES_LAYER_ID` `"line-opacity"` and `FLAT_POWER_TOWERS_LAYER_ID` `"circle-opacity"` / `"circle-stroke-opacity"`) as an interim guard until Milestone 6 replaces `style-diff.ts` with `RuntimeStyleCoordinator`.
5. Reduce `packages/cartographer/lib/layer-toggles.ts` regexes to fallback-only for custom runtime layers, update `packages/cartographer/lib/layer-toggles.test.ts` to verify metadata-first ownership, and expand `layers.test.ts` to validate the complete composed post-asphalt Earth style with `validateStyleMin` (fixing mock source types such as `land-underlay: "geojson"` and removing the `"source-layer"` error filter).

### Milestone 6: Arbitrated `RuntimeStyleCoordinator` powered by `@maplibre/maplibre-gl-style-spec` `diff()`

1. Introduce a lightweight `RuntimeStyleCoordinator` bound to the MapLibre instance owning:
   - Layered visibility leases (`userToggle` combined with active WebGL2 takeover suppressions, kept imperative rather than `global-state` so visibility changes never trigger `_reloadSource()`).
   - Composable filter clauses (`baseFilter` combined with every active owner predicate so `LayerToggleControl` and `landmarks/bridge-suppression.ts` never overwrite each other).
   - Paint-property and zoom-range claims keyed by `(layerID, paintProperty)` (not whole-layer) so `SceneLookSync` never clobbers `land-texture-reveal.ts` (`("land_texture", "raster-opacity")`), `AdaptiveBackground.tsx`, `pitch-labels.ts`, `VectorBuildings`, or power-line overrides, while `#1464`'s `LookPaintBindings` fast path can independently drive `("land_texture", "raster-brightness-max" | "raster-brightness-min" | "raster-saturation" | "raster-contrast" | "raster-hue-rotate")` and other 60 fps surface-palette bindings through the same coordinator without racing Look Dev diffs.
   - Slot-anchor lookup (`coordinator.beforeSlot(slot)` accepting both `EARTH_SLOTS` and `STANDARD_SLOT_ALIASES` `bottom`/`middle`/`top`, backed by `metadata["mailwoman:slot"]`): anchor `Crosswalks` before `"surface-markings"` / `"bridge-markings"`, and anchor 3D/atmosphere custom layers (`Scene3D`, `VectorBuildings`, `Trees3D`, `CompactBuildings`, `HorizonHaze`, `GlobeAtmosphere`) before `"point-labels"` (keeping 3D geometry above surface line-placed labels and beneath upright point symbols, matching `mercator-world.ts`).
2. Replace the manual `stringifyJSON` diff loop in `packages/earth/lib/scene/look/style-diff.ts` with `diff(prevStub, nextStub)` from `@maplibre/maplibre-gl-style-spec`, filtered through `RuntimeStyleCoordinator`'s property-claim table, explicitly ignoring `setGlobalState` commands (so Look Dev edits above `15.75z` never reset `asphaltActive`) and guarding `addLayer`/`removeLayer`.
3. Move the `biome-texture` to `NatureLandcover` crossfade rule out of `LayerToggleControl.tsx` into a declarative reactive rule registered beside `land-texture-reveal.ts`.

### Milestone 7: Deferred follow-up goals (explicitly out of scope for this run)

1. **`@mailwoman/platform-node` and WebCrypto `core/license` extraction**: Follow-up goal splitting `packages/core/lib/{fs,module,scripting,env,api,html,data-root,paths}` (`46+` callers) into `@mailwoman/platform-node` and migrating the `~300` callers of `@mailwoman/core/{crypto,license}` into `@mailwoman/license/product/*` once `@mailwoman/sdk` is blessed.
2. **Coordinated `hrt` tile-contract additions (`#1169` and `#1463`)**: `maplibre-gl@6.23.1` still lacks native multi-zoom DEM or vector LOD crossfades. Document the minimal `hrt` additions (per-feature `min_zoom` on `water` and `landcover` polygons, plus pre-despiked/scale-space-filtered low-zoom DEM or relief pyramids) to retire client-side LOD clones in a future planet refresh.
3. **Mapbox developer ergonomics polish**: Forward `bbox`, `types`, `language`, `reverseGeocode`, comma-string `countries`, `{ longitude, latitude }` `proximity`, `mapboxgl`/`maplibregl` alias, and `{ feature, result: feature }` event payloads in `@mailwoman/maplibre-geocoder`'s `control.ts`, and add optional `elevationReference?: "ground" | "sea"` on `Landmark` in `packages/structures/lib/landmarks.ts` matching Mapbox's `model-elevation-reference`.
4. **Unified corner scene drawer and lighting-coupled 2D/3D surface palette (`#1464`)**: Builds directly on Milestones 3 through 6 (`composeEarthStyle()`, `EARTH_SLOTS`, MapLibre v6 `global-state`, and `RuntimeStyleCoordinator`) to add `LookPaintBindings`, `twilightLabels`, `resolveSurfacePalette`, and the unified corner drawer in `@mailwoman/maplibre-scene-controls`.

## Stop conditions

Stop and report to the operator if any of the following occurs:

- Live browser verification shows that `map.setGlobalStateProperty("asphaltActive", ...)` doesn't interpolate `*-transition` smoothly or triggers unexpected tile/source reloads in `maplibre-gl@6.23.1` (fall back to the unified composer pass + `diff()` without `global-state`).
- `@mailwoman/sdk` hasn't yet been blessed on npm (confirm `npm view @mailwoman/sdk` succeeds before Milestone 2.2 adds `@mailwoman/sdk` to published workspace `dependencies`).
- Any visual regression appears in live Earth verification across globe (`z1..z3`), regional (`z4..z11`), city (`z12..z15`), and street/pitched (`z16..z19`) views.
- Any check (`yarn compile`, `vitest`, `yarn lint:oxfmt`, `yarn oxlint`, `yarn health`, `cargo test -p registry-core`, `yarn release:preflight`, Vale, or `@mailwoman/earth build`) fails after direct fixes.

## Verification checklist before completion

- `yarn compile`, `yarn lint:oxfmt`, `yarn oxlint`, `yarn health` (covering `health:architecture` / `dependency-cruiser`, `bundle-graph`, `package-license`, `spdx-header`, `readme-i18n`, `duplicate-exported-shape`, `workspace-exports`, `workspace-files`, `module-reexports`, `tsconfig-references`, `side-effects`, `third-party-notices`, `formal-tables`), `node config/vale/lint-prose.ts -s code`, `node config/vale/lint-prose.ts -s docs`, `cargo test -p registry-core`, and `yarn workspace @mailwoman/earth build` all exit `0` with `0` errors and `0` warnings.
- `yarn vitest run packages/license packages/registry packages/sdk packages/core packages/maplibre-geocoder packages/cartographer packages/earth packages/maplibre-scene-controls packages/tile-worker lib/release-kit/release/stage.integration.test.ts` and `yarn workspace @mailwoman/react test:node` all exit `0`, with full post-asphalt `validateStyleMin` and toggle-coverage tests passing.
- Packed tarball audit (`verifyTarball`) passes on `@mailwoman/registry`, `@mailwoman/sdk`, and `@mailwoman/maplibre-geocoder`, and bundle inspection confirms `@protomaps/basemaps` contributes `0` bytes to `packages/earth/dist/`.
- Live Earth preview on `http://localhost:7771/`: `0` console errors and `0` missing-switch warnings across globe, regional relief, San Francisco landcover and `15.75z` asphalt transition, Manhattan pitched 3D buildings, and LayerToggleControl toggles (`biome-texture`, `paths-trails`, `inland-water`, `relief`, `protected-borders`).
