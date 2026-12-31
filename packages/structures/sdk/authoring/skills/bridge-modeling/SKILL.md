---
name: bridge-modeling
description: Authoring georeferenced 3D suspension and truss bridges in Blender with socket-based tower overrides and loaded-only 2D deck handoff.
---

# Bridge Modeling and Deck Handoff

Use this procedure when modeling a major landmark bridge such as the Brooklyn Bridge for Mailwoman Earth.

## Coordinate chainage and alignment

1. Reconcile archival engineering drawings (such as Library of Congress HAER sheets) against live OpenStreetMap roadway approach coordinates.
2. Place the origin `(0, 0, 0)` at the span midpoint above mean high water (`Z = 0`) and align local `+Y` along the main crossing azimuth (`yaw` in clockwise degrees from true north).
3. Match anchorages and deck approach elevations to the OSM abutment coordinates so the 3D deck meets 2D approach roads without lateral offset.

## Socket-based designer overrides

1. Declare explicit Empty socket names for every tower cable saddle (`socket.cable_saddle.*`) and deck seat (`socket.deck_bearing`).
2. Call `common.load_artist_override` for each tower (`artist/tower.<side>.blend`) with `use_scripts=False`.
3. Synthesize main suspension cables, vertical suspenders, and diagonal stays directly from resolved socket coordinates.
4. Refuse builds with a non-zero exit code when any required socket is absent from an artist `.blend` override, leaving the artist file unmodified.

## Loaded-only 2D corridor suppression

1. Record `suppressBridgeCorridor` as a closed `[lon, lat]` polygon covering the modeled suspension span in `packages/structures/data/landmarks.json`.
2. Suppress 2D `roads_bridges_*` layers, bridge lane dividers, and bridge bike lanes only while the 3D bridge mesh is resident in `LandmarksLayer`.
3. Restore the 2D bridge deck automatically on unload, zoom out, or 404 fetch failure so routing and picking remain functional.
