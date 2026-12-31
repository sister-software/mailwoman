---
name: visual-validation
description: Verifying Blender landmark exports and live Mailwoman Earth browser renders across azimuth, pitch, horizon mist, and fallback views.
---

# Visual Validation for Earth Landmarks

Run these checks before registering a newly authored landmark or changing `LandmarksLayer`.

## Offline 8-azimuth inspection

1. Build the landmark with `--render-azimuths` so `common.render_azimuth_previews` renders `cam_az_000.png` through `cam_az_315.png`.
2. Inspect at least one elevation view and one three-quarter view to confirm open arches, non-inverted normals, non-overlapping trim panels, and continuous cable attachments.
3. Verify `build-report.json` triangle counts and GLB byte sizes stay within the target LOD budget.

## Live Earth browser checks

1. Rebuild `@mailwoman/earth` and open the preview server at `http://localhost:7771/`.
2. Check pitched close-up views (`55°..65°` pitch) to verify lighting matches adjacent compact buildings, shadows face the same azimuth, and horizon mist blends smoothly at distance.
3. Check top-down views (`0°` pitch) to verify pitch-accordion flattening aligns with neighboring rooftops without z-fighting.
4. Check base-footprint and 2D bridge-deck suppression: verify no duplicate procedural box or water-level bridge deck appears while the landmark is loaded, and verify rollback restoration when the GLB request returns 404.
5. Confirm zero browser console errors and zero uncaught page errors across every checked viewport.
