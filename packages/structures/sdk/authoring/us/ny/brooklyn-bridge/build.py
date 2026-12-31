# SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
# SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

"""Parametric Blender generator for the Brooklyn Bridge (John A. Roebling, 1883).

Measured references reconciled against Library of Congress HAER NY-1234 and OSM East River
roadways (`way/46177152` and `way/432550255`):
- Anchor (exact suspension midspan): [-73.9963475, 40.7056985], yaw 136.18 deg clockwise
- Local +Y runs from Manhattan (-Y) to Brooklyn (+Y); local +X runs across the 26 m deck
- Main river span between granite towers: 486.3 m (towers at y = -243.15 m and +243.15 m)
- Side spans (tower to anchorage): 283.5 m each (anchorages at y = -526.65 m and +526.65 m)
- Masonry granite towers: 84.3 m tall, 42.7 m wide x 17.4 m thick, twin pointed Gothic arches
- Midspan deck height: 41.1 m above MHW, sloping smoothly down to anchorages (25.5 m)
- Supports socket-based artist overrides (`artist/tower.manhattan.blend`, `artist/tower.brooklyn.blend`)
  reading explicit saddle and deck-bearing sockets before synthesizing cables and stays.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "blender"))

import common  # noqa: E402

# HAER NY-1234 suspension dimensions in meters.
MAIN_SPAN = 486.30
SIDE_SPAN = 283.50
HALF_MAIN = MAIN_SPAN * 0.5  # 243.15 m
ANCHORAGE_Y = HALF_MAIN + SIDE_SPAN  # 526.65 m
TOWER_HEIGHT = 84.30
TOWER_WIDTH = 42.70
TOWER_DEPTH = 17.40
DECK_WIDTH = 26.00
PROMENADE_WIDTH = 5.40
DECK_MIDSPAN_Z = 41.10
DECK_TOWER_Z = 36.30
DECK_ANCHORAGE_Z = 25.50
SADDLE_Z = 82.80
CABLE_MIDSPAN_Z = 43.20
CABLE_XS = (-12.2, -4.4, 4.4, 12.2)

TOWER_SOCKETS = [
    "socket.cable_saddle.outer_west",
    "socket.cable_saddle.inner_west",
    "socket.cable_saddle.inner_east",
    "socket.cable_saddle.outer_east",
    "socket.deck_bearing",
]


def deck_z_at(y: float) -> float:
    """Smooth parabolic longitudinal deck profile matching HAER clearances."""
    ay = abs(y)
    if ay <= HALF_MAIN:
        t = ay / HALF_MAIN
        return DECK_MIDSPAN_Z - (DECK_MIDSPAN_Z - DECK_TOWER_Z) * (t * t)
    t = min(1.0, (ay - HALF_MAIN) / SIDE_SPAN)
    return DECK_TOWER_Z - (DECK_TOWER_Z - DECK_ANCHORAGE_Z) * t


def build_gothic_tower(
    name: str,
    ty: float,
    lod: int,
    granite: object,
    granite_trim: object,
    granite_dark: object,
    gen: object,
) -> dict[str, tuple[float, float, float]]:
    """Constructs one twin-arch masonry granite tower with pointed Gothic openings."""
    # Submerged foundation skirt down to -3 m + base pier up to deck height.
    common.add_box(f"{name}.base", (0.0, ty, 16.5), (TOWER_WIDTH, TOWER_DEPTH, 39.0), granite, gen)
    common.add_box(
        f"{name}.waterline_plinth",
        (0.0, ty, 1.5),
        (TOWER_WIDTH + 2.4, TOWER_DEPTH + 2.4, 6.0),
        granite_trim,
        gen,
    )
    common.add_box(
        f"{name}.deck_cornice",
        (0.0, ty, DECK_TOWER_Z - 0.8),
        (TOWER_WIDTH + 1.8, TOWER_DEPTH + 1.8, 1.6),
        granite_trim,
        gen,
    )

    # Three tapered masonry buttress piers rising between and outside the two roadways.
    pier_xs = (-16.2, 0.0, 16.2)
    pier_ws = (8.8, 6.6, 8.8)
    arch_top_z = 72.0
    pier_h = arch_top_z - DECK_TOWER_Z
    pier_mid_z = DECK_TOWER_Z + pier_h * 0.5
    upper_depth = TOWER_DEPTH - 2.2

    for idx, (px, pw) in enumerate(zip(pier_xs, pier_ws)):
        common.add_box(
            f"{name}.pier_{idx}",
            (px, ty, pier_mid_z),
            (pw, upper_depth, pier_h),
            granite,
            gen,
        )
        if lod == 0:
            # Projecting masonry buttresses on the river faces.
            common.add_box(
                f"{name}.buttress_{idx}",
                (px, ty, DECK_TOWER_Z + pier_h * 0.45),
                (pw * 0.55, upper_depth + 2.0, pier_h * 0.90),
                granite_trim,
                gen,
            )

    # Pointed Gothic arch heads closing the top of each twin roadway opening.
    for side_idx, arch_cx in enumerate((-7.8, 7.8)):
        # Two angled stone arch haunches framing a pointed Gothic peak at z = 71.0 m.
        half_span = 4.6
        spring_z = 60.5
        crown_z = 71.2
        steps = 6 if lod == 0 else 3
        for side_sign in (-1.0, 1.0):
            profile: list[tuple[float, float]] = [
                (arch_cx + side_sign * half_span, spring_z),
                (arch_cx + side_sign * half_span, arch_top_z),
                (arch_cx, arch_top_z),
            ]
            for s in range(steps + 1):
                t = s / steps
                # Pointed ogive curve from crown down to haunch.
                x = arch_cx + side_sign * half_span * (t**1.15)
                z = crown_z - (crown_z - spring_z) * (t**1.45)
                profile.append((x, z))
            common.add_prism_extrude_y(
                f"{name}.gothic_arch_{side_idx}_{'w' if side_sign < 0 else 'e'}",
                profile,
                ty - upper_depth * 0.5,
                ty + upper_depth * 0.5,
                granite_dark if lod == 0 else granite,
                gen,
            )

    # Upper attic wall and bold projecting granite cornice crown (72.0 .. 84.3 m).
    common.add_box(
        f"{name}.attic",
        (0.0, ty, 76.5),
        (TOWER_WIDTH - 2.6, upper_depth, 9.0),
        granite,
        gen,
    )
    common.add_box(
        f"{name}.crown_cornice",
        (0.0, ty, 82.4),
        (TOWER_WIDTH + 0.8, upper_depth + 2.6, 2.8),
        granite_trim,
        gen,
    )
    common.add_box(
        f"{name}.cap",
        (0.0, ty, 84.0),
        (TOWER_WIDTH - 1.2, upper_depth + 0.8, 0.7),
        granite_dark,
        gen,
    )

    sockets: dict[str, tuple[float, float, float]] = {}
    for sock_name, cx in zip(TOWER_SOCKETS[:4], CABLE_XS):
        pos = (cx, ty, SADDLE_Z)
        common.add_socket_empty(f"{name}.{sock_name}", pos, gen)
        sockets[sock_name] = pos
    bearing_pos = (0.0, ty, DECK_TOWER_Z)
    common.add_socket_empty(f"{name}.socket.deck_bearing", bearing_pos, gen)
    sockets["socket.deck_bearing"] = bearing_pos
    return sockets


def build_bridge(lod: int, artist_dir: Path) -> dict[str, object]:
    """Constructs the Brooklyn Bridge across LOD 0 (close), 1 (medium), and 2 (distant)."""
    cols = common.reset_scene()
    gen = cols["generated"]
    artist = cols["artist"]

    granite = common.make_material("Rosendale_Granite", "#c4bcb0", roughness=0.88)
    granite_trim = common.make_material("Granite_Trim", "#d4ccc0", roughness=0.84)
    granite_dark = common.make_material("Granite_Shadow", "#a8a095", roughness=0.90)
    asphalt = common.make_material("Bridge_Deck_Asphalt", "#7f848a", roughness=0.92)
    bike_green = common.make_material("Bridge_Bike_Lane", "#459681", roughness=0.86)
    lane_white = common.make_material("Bridge_Lane_Marking", "#e6e8eb", roughness=0.82)
    timber = common.make_material("Promenade_Timber", "#cbb08c", roughness=0.85)
    steel = common.make_material("Bridge_Steel", "#aeb6be", roughness=0.55, metallic=0.25)

    # 1. Resolve Manhattan and Brooklyn towers (loading artist overrides when present).
    tower_sockets: dict[str, dict[str, tuple[float, float, float]]] = {}
    for key, ty in (("tower.manhattan", -HALF_MAIN), ("tower.brooklyn", HALF_MAIN)):
        override = common.load_artist_override(artist_dir, key, TOWER_SOCKETS, artist)
        if override is not None:
            tower_sockets[key] = override
        else:
            tower_sockets[key] = build_gothic_tower(key, ty, lod, granite, granite_trim, granite_dark, gen)

    # 2. Masonry anchorages seated below the roadway soffit (body below cornice to prevent z-fighting).
    anch_cornice_h = 1.0
    anch_top_z = DECK_ANCHORAGE_Z - 2.2
    anch_body_top_z = anch_top_z - anch_cornice_h
    anch_body_h = anch_body_top_z + 3.0
    anch_body_mid_z = -3.0 + anch_body_h * 0.5
    for side, ay in (("anchorage.manhattan", -ANCHORAGE_Y), ("anchorage.brooklyn", ANCHORAGE_Y)):
        common.add_box(side, (0.0, ay, anch_body_mid_z), (34.0, 34.0, anch_body_h), granite, gen)
        common.add_box(
            f"{side}.cornice",
            (0.0, ay, anch_body_top_z + anch_cornice_h * 0.5),
            (35.4, 35.4, anch_cornice_h),
            granite_trim,
            gen,
        )

    # 3. Continuous sloped roadway deck, 3D bike lane, lane markings, promenade, and steel trusses.
    deck_segments = 24 if lod == 0 else (16 if lod == 1 else 10)
    deck_half_len = ANCHORAGE_Y + 17.0
    total_y = deck_half_len * 2.0
    dy = total_y / deck_segments

    for i in range(deck_segments):
        y0 = -deck_half_len + i * dy
        y1 = y0 + dy
        ym = 0.5 * (y0 + y1)
        z0 = deck_z_at(y0)
        z1 = deck_z_at(y1)
        zm = 0.5 * (z0 + z1)
        pitch = math.atan2(z1 - z0, y1 - y0)
        seg_len = math.hypot(y1 - y0, z1 - z0) + 0.2

        common.add_box(
            f"deck.roadway.{i:02d}",
            (0.0, ym, zm - 1.1),
            (DECK_WIDTH, seg_len, 2.2),
            asphalt,
            gen,
            rotation_xyz=(pitch, 0.0, 0.0),
        )
        if lod <= 1:
            # Protected two-way green bicycle lane positioned clear of the inner west cable (-4.4 m).
            common.add_box(
                f"deck.bike_lane.{i:02d}",
                (-6.5, ym, zm + 0.06),
                (2.2, seg_len, 0.12),
                bike_green,
                gen,
                rotation_xyz=(pitch, 0.0, 0.0),
            )
            # Subtle white carriageway lane stripes centered inside each motor roadway.
            for stripe_idx, sx in enumerate((-9.9, 8.3)):
                common.add_box(
                    f"deck.lane_stripe.{i:02d}.{stripe_idx}",
                    (sx, ym, zm + 0.06),
                    (0.28, seg_len * 0.55, 0.10),
                    lane_white,
                    gen,
                    rotation_xyz=(pitch, 0.0, 0.0),
                )
        common.add_box(
            f"deck.promenade.{i:02d}",
            (0.0, ym, zm + 1.8),
            (PROMENADE_WIDTH, seg_len, 0.7),
            timber,
            gen,
            rotation_xyz=(pitch, 0.0, 0.0),
        )
        if lod <= 1:
            for tx_idx, tx in enumerate((-12.6, 12.6)):
                common.add_box(
                    f"deck.truss.{i:02d}.{tx_idx}",
                    (tx, ym, zm + 1.4),
                    (0.7, seg_len, 3.6),
                    steel,
                    gen,
                    rotation_xyz=(pitch, 0.0, 0.0),
                )

    # 4. Four parabolic main suspension cables anchored directly to resolved tower sockets.
    cable_sides = 6 if lod == 0 else 4
    cable_radius = 0.45 if lod <= 1 else 0.65
    main_steps = 20 if lod == 0 else (12 if lod == 1 else 8)
    side_steps = 10 if lod == 0 else (6 if lod == 1 else 4)
    cable_endpoints: dict[str, dict[str, tuple[float, float, float]]] = {}

    for sock_name, default_x in zip(TOWER_SOCKETS[:4], CABLE_XS):
        p_man = tower_sockets["tower.manhattan"][sock_name]
        p_bk = tower_sockets["tower.brooklyn"][sock_name]
        cable_endpoints[sock_name] = {"manhattan": p_man, "brooklyn": p_bk}

        # Main river span parabola passing exactly through p_man and p_bk.
        main_pts: list[tuple[float, float, float]] = []
        for s in range(main_steps + 1):
            t = s / main_steps
            x = p_man[0] + (p_bk[0] - p_man[0]) * t
            y = p_man[1] + (p_bk[1] - p_man[1]) * t
            z_chord = p_man[2] + (p_bk[2] - p_man[2]) * t
            sag = 4.0 * t * (1.0 - t) * (0.5 * (p_man[2] + p_bk[2]) - CABLE_MIDSPAN_Z)
            main_pts.append((x, y, z_chord - sag))

        for s in range(main_steps):
            common.add_tube(
                f"cable.main.{sock_name}.{s:02d}",
                main_pts[s],
                main_pts[s + 1],
                cable_radius,
                cable_sides,
                steel,
                gen,
            )

        # Vertical suspenders along the main span (LOD 0 and 1).
        if lod <= 1:
            stride = 1 if lod == 0 else 2
            for s in range(1, main_steps, stride):
                px, py, pz = main_pts[s]
                dz = deck_z_at(py)
                if pz - dz > 1.5:
                    common.add_tube(
                        f"suspender.main.{sock_name}.{s:02d}",
                        (px, py, dz),
                        (px, py, pz),
                        0.16,
                        4,
                        steel,
                        gen,
                    )

        # Side spans from each tower saddle down to its anchorage.
        for end_name, p_tower, ay in (
            ("manhattan", p_man, -ANCHORAGE_Y + 6.0),
            ("brooklyn", p_bk, ANCHORAGE_Y - 6.0),
        ):
            p_anch = (default_x, ay, DECK_ANCHORAGE_Z + 1.0)
            side_pts: list[tuple[float, float, float]] = []
            for s in range(side_steps + 1):
                t = s / side_steps
                x = p_tower[0] + (p_anch[0] - p_tower[0]) * t
                y = p_tower[1] + (p_anch[1] - p_tower[1]) * t
                z_lin = p_tower[2] + (p_anch[2] - p_tower[2]) * t
                side_sag = 4.0 * t * (1.0 - t) * 7.5
                side_pts.append((x, y, z_lin - side_sag))

            for s in range(side_steps):
                common.add_tube(
                    f"cable.side.{end_name}.{sock_name}.{s:02d}",
                    side_pts[s],
                    side_pts[s + 1],
                    cable_radius,
                    cable_sides,
                    steel,
                    gen,
                )

            if lod == 0:
                for s in range(1, side_steps):
                    px, py, pz = side_pts[s]
                    dz = deck_z_at(py)
                    if pz - dz > 2.0:
                        common.add_tube(
                            f"suspender.{end_name}.{sock_name}.{s:02d}",
                            (px, py, dz),
                            (px, py, pz),
                            0.14,
                            4,
                            steel,
                            gen,
                        )

    # 5. Roebling's signature diagonal radiating stays from both towers (LOD 0 and 1).
    if lod <= 1:
        stay_offsets = (36.0, 72.0, 108.0, 144.0, 180.0) if lod == 0 else (55.0, 115.0, 175.0)
        for t_key in ("tower.manhattan", "tower.brooklyn"):
            for sock_name in (TOWER_SOCKETS[0], TOWER_SOCKETS[3]):
                p_top = tower_sockets[t_key][sock_name]
                for dir_sign in (-1.0, 1.0):
                    for dist in stay_offsets:
                        target_y = p_top[1] + dir_sign * dist
                        if abs(target_y) >= ANCHORAGE_Y - 12.0:
                            continue
                        common.add_tube(
                            f"stay.{t_key}.{sock_name}.{int(dist)}.{'p' if dir_sign > 0 else 'n'}",
                            p_top,
                            (p_top[0], target_y, deck_z_at(target_y) + 0.5),
                            0.15,
                            4,
                            steel,
                            gen,
                        )

    cameras = common.setup_azimuth_cameras(
        cols["cameras"], (0.0, 0.0, 35.0), distance=820.0, elevation_deg=24.0
    )
    return {"cols": cols, "cameras": cameras, "cable_endpoints": cable_endpoints}


def main() -> None:
    args = common.parse_cli_args(sys.argv)
    out_dir = Path(args.get("out", ".")).resolve()
    artist_dir = Path(args.get("artist-dir", Path(__file__).parent / "artist")).resolve()
    lods_raw = args.get("lods", "0,1,2")
    lods = [int(x) for x in lods_raw.split(",") if x.strip()]
    render_azimuths = args.get("render-azimuths") == "1"

    exports: dict[str, object] = {}
    last_endpoints: dict[str, object] = {}
    azimuths: list[str] = []

    for lod in lods:
        state = build_bridge(lod, artist_dir)
        cols = state["cols"]
        last_endpoints = state["cable_endpoints"]
        glb_path = out_dir / f"brooklyn-bridge-lod{lod}.glb"
        stats = common.export_glb(glb_path, [cols["generated"], cols["artist"]])
        exports[f"lod{lod}"] = stats
        if render_azimuths and lod == 0:
            azimuths = common.render_azimuth_previews(out_dir / "azimuths", state["cameras"])

    common.write_build_report(
        out_dir / "build-report.json",
        {
            "id": "brooklyn-bridge",
            "anchor": [-73.9963475, 40.7056985],
            "yaw": 136.38,
            "height": TOWER_HEIGHT,
            "cable_endpoints": last_endpoints,
            "azimuths": azimuths,
            "exports": exports,
        },
    )


if __name__ == "__main__":
    main()
