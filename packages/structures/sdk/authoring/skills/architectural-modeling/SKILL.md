---
name: architectural-modeling
description: Authoring deterministic multi-material landmark buildings and monuments in headless Blender for Mailwoman Earth GLB v2 delivery.
---

# Architectural Landmark Modeling

Use this procedure when creating or updating a civic monument, museum, triumphal arch, or landmark building under `packages/structures/sdk/authoring/` (and later `mailwoman/ffs/structures/`).

## Prerequisites

1. Verify source license eligibility and `depictedWorkRights` in `packages/structures/lib/<cc>/sources.ts` before downloading or tracing third-party reference assets.
2. Fetch authoritative footprint coordinates, clockwise azimuth from true north, and OSM element identifiers from OpenStreetMap or public-domain archives such as Library of Congress HABS/HAER.

## Coordinate frame and scene contract

1. Call `common.reset_scene()` to configure metric meters (`scale_length = 1.0`) and create four collections: `context` (locked), `generated`, `artist`, and `cameras`.
2. Model in local metric ENU coordinates where `+X` is local east, `+Y` is local north, and `+Z` is vertical height above the anchor ground plane (`Z = 0`).
3. Add a foundation skirt extending at least `0.4 m` below `Z = 0` on flat sites and at least `2.0 m` on hillside sites so downhill gaps beneath the plinth stay hidden.
4. Keep authoring-frame origin and scale intact. Export through `common.export_glb` and convert with `convertLandmarkModel(..., { preserveOrigin: true, preserveScale: true, preserveMaterials: true })`.

## Material palette and LOD budgets

1. Assign matte cartographic Principled BSDF materials via `common.make_material` (`roughness` in `0.78..0.92` for masonry, `0.45..0.65` for painted metal).
2. Keep `lod0` under `2,500` triangles for monuments and `15,000` triangles for large museums, and keep `lod1` under `40%` of `lod0` triangles.
3. Preserve designer overrides by calling `common.load_artist_override` before generating procedural sub-assemblies, and require explicit Empty sockets for every attached feature.

## Verification

1. Run `node packages/structures/sdk/authoring/runner.run.ts --id <id> --script <build.py> --publish <dir> --render-azimuths`.
2. Inspect the 8-azimuth PNGs and confirm silhouette proportions, open arches, and material contrast before registering the landmark in `packages/structures/data/landmarks.json`.
