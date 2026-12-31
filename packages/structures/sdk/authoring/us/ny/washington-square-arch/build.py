# SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
# SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

"""Parametric Blender generator for Washington Square Arch (Stanford White, 1892).

Reference dimensions (NYC Parks / OSM way/248166269):
- Footprint: 19.08 m wide (along X) x 6.96 m deep (along Y)
- Overall height: 23.5 m (77 ft) above park plaza ground (Z = 0)
- Semicircular triumphal arch opening: 9.14 m span (30 ft), crown at 14.3 m (47 ft)
- Anchor: [-73.9971025, 40.7312347], yaw 32.71 deg clockwise from true north
- Exports multi-material GLB v2 LODs (`lod0` detailed, `lod1` distant)
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "blender"))

import common  # noqa: E402

# Measured envelope matching OSM way/248166269 and Stanford White's 1892 Tuckahoe marble arch.
ARCH_WIDTH = 19.08
ARCH_DEPTH = 6.96
ARCH_HEIGHT = 23.50
OPENING_SPAN = 9.14
SPRING_Z = 9.73  # Crown = 9.73 + 4.57 = 14.30 m
ARCH_RADIUS = OPENING_SPAN * 0.5
PIER_WIDTH = (ARCH_WIDTH - OPENING_SPAN) * 0.5  # 4.97 m each side


def build_arch(lod: int, artist_dir: Path) -> dict[str, object]:
    """Constructs Washington Square Arch at `lod` (`0` = close detailed, `1` = distant)."""
    cols = common.reset_scene()
    gen = cols["generated"]
    artist = cols["artist"]

    marble = common.make_material("Tuckahoe_Marble", "#e3ddd3", roughness=0.82)
    marble_trim = common.make_material("Marble_Trim", "#d5cec2", roughness=0.85)
    marble_recess = common.make_material("Marble_Recess", "#c2bab0", roughness=0.88)

    override_sockets = common.load_artist_override(
        artist_dir,
        "arch.main",
        ["socket.crown.top"],
        artist,
    )

    if override_sockets is None:
        # 1. Stepped marble pier plinths (east and west piers flanking the open archway).
        for side, sign in (("west", -1.0), ("east", 1.0)):
            px = sign * (ARCH_RADIUS + PIER_WIDTH * 0.5)
            # Lower plinth footing + subtle 0.4 m skirt below Z = 0 for clean ground contact.
            common.add_box(
                f"pier.{side}.base",
                (px, 0.0, 0.70),
                (PIER_WIDTH + 0.60, ARCH_DEPTH + 0.60, 2.20),
                marble_trim,
                gen,
            )
            common.add_box(
                f"pier.{side}.pedestal",
                (px, 0.0, 3.00),
                (PIER_WIDTH + 0.25, ARCH_DEPTH + 0.25, 2.40),
                marble,
                gen,
            )
            # Main pier shaft up to the arch springing cornice.
            common.add_box(
                f"pier.{side}.shaft",
                (px, 0.0, 6.95),
                (PIER_WIDTH, ARCH_DEPTH, 5.50),
                marble,
                gen,
            )
            # Impost molding at arch springing line.
            common.add_box(
                f"pier.{side}.impost",
                (px, 0.0, SPRING_Z),
                (PIER_WIDTH + 0.45, ARCH_DEPTH + 0.45, 0.65),
                marble_trim,
                gen,
            )

            if lod == 0:
                # Front and back sculpted relief niches and carved roundels on both piers.
                for face_name, fy in (("north", 1.0), ("south", -1.0)):
                    common.add_box(
                        f"pier.{side}.{face_name}.pilaster_outer",
                        (px + sign * (PIER_WIDTH * 0.36), fy * (ARCH_DEPTH * 0.5 + 0.14), 7.1),
                        (0.82, 0.28, 9.2),
                        marble_trim,
                        gen,
                    )
                    common.add_box(
                        f"pier.{side}.{face_name}.medallion",
                        (px, fy * (ARCH_DEPTH * 0.5 + 0.16), 11.4),
                        (1.65, 0.32, 1.65),
                        marble_recess,
                        gen,
                    )
                    # Sculptural plinths flanking the north face (Washington as Commander / President).
                    if face_name == "north":
                        common.add_box(
                            f"pier.{side}.statue_plinth",
                            (px, fy * (ARCH_DEPTH * 0.5 + 0.55), 3.6),
                            (1.6, 1.1, 4.2),
                            marble_trim,
                            gen,
                        )

        # 2. Spandrel wall above the open semicircular arch (true open void beneath!).
        arc_steps = 18 if lod == 0 else 10
        entablature_bottom_z = 16.40
        half_w = ARCH_WIDTH * 0.5

        # Build left and right spandrel profiles so the mesh stays convex-safe with open arch void.
        for side, sign in (("west", -1.0), ("east", 1.0)):
            half_steps = arc_steps // 2
            profile: list[tuple[float, float]] = [
                (sign * half_w, SPRING_Z),
                (sign * half_w, entablature_bottom_z),
                (0.0, entablature_bottom_z),
            ]
            # Trace from crown (angle pi/2) down to springing point (angle pi or 0).
            start_ang = math.pi * 0.5
            end_ang = math.pi if sign < 0 else 0.0
            for i in range(half_steps + 1):
                t = i / half_steps
                ang = start_ang + (end_ang - start_ang) * t
                ax = math.cos(ang) * ARCH_RADIUS
                az = SPRING_Z + math.sin(ang) * ARCH_RADIUS
                profile.append((ax, az))
            common.add_prism_extrude_y(
                f"arch.spandrel.{side}",
                profile,
                -ARCH_DEPTH * 0.5,
                ARCH_DEPTH * 0.5,
                marble,
                gen,
            )

        # Recessed stone archivolt ring + projecting keystone at the arch crown.
        if lod == 0:
            ring_segments = 16
            outer_r = ARCH_RADIUS + 0.72
            for i in range(ring_segments):
                a0 = math.pi * (i / ring_segments)
                a1 = math.pi * ((i + 1) / ring_segments)
                seg_profile = [
                    (math.cos(a0) * ARCH_RADIUS, SPRING_Z + math.sin(a0) * ARCH_RADIUS),
                    (math.cos(a1) * ARCH_RADIUS, SPRING_Z + math.sin(a1) * ARCH_RADIUS),
                    (math.cos(a1) * outer_r, SPRING_Z + math.sin(a1) * outer_r),
                    (math.cos(a0) * outer_r, SPRING_Z + math.sin(a0) * outer_r),
                ]
                common.add_prism_extrude_y(
                    f"arch.archivolt.{i:02d}",
                    seg_profile,
                    -(ARCH_DEPTH * 0.5 + 0.16),
                    ARCH_DEPTH * 0.5 + 0.16,
                    marble_trim,
                    gen,
                )

        # Prominent projecting keystone at the top of the opening.
        common.add_box(
            "arch.keystone",
            (0.0, 0.0, SPRING_Z + ARCH_RADIUS + 0.55),
            (1.35, ARCH_DEPTH + 0.65, 1.85),
            marble_trim,
            gen,
        )

        # 3. Entablature, star/dentil frieze, main cornice, inscribed attic, and stepped parapet cap.
        common.add_box(
            "entablature.architrave",
            (0.0, 0.0, 16.85),
            (ARCH_WIDTH + 0.40, ARCH_DEPTH + 0.40, 0.90),
            marble_trim,
            gen,
        )
        common.add_box(
            "entablature.frieze",
            (0.0, 0.0, 17.85),
            (ARCH_WIDTH + 0.20, ARCH_DEPTH + 0.20, 1.10),
            marble_recess,
            gen,
        )
        common.add_box(
            "entablature.cornice",
            (0.0, 0.0, 18.85),
            (ARCH_WIDTH + 1.35, ARCH_DEPTH + 1.35, 0.90),
            marble_trim,
            gen,
        )
        # Attic block with central inscription recess and end pedestals.
        common.add_box(
            "attic.main",
            (0.0, 0.0, 21.00),
            (ARCH_WIDTH - 0.10, ARCH_DEPTH - 0.10, 3.40),
            marble,
            gen,
        )
        if lod == 0:
            for face_name, fy in (("north", 1.0), ("south", -1.0)):
                common.add_box(
                    f"attic.inscription.{face_name}",
                    (0.0, fy * (ARCH_DEPTH * 0.5 + 0.04), 21.05),
                    (9.8, 0.24, 2.2),
                    marble_recess,
                    gen,
                )
        common.add_box(
            "attic.cap",
            (0.0, 0.0, 23.10),
            (ARCH_WIDTH + 0.55, ARCH_DEPTH + 0.55, 0.80),
            marble_trim,
            gen,
        )
        common.add_socket_empty("socket.crown.top", (0.0, 0.0, ARCH_HEIGHT), gen)

    cameras = common.setup_azimuth_cameras(cols["cameras"], (0.0, 0.0, ARCH_HEIGHT * 0.45), distance=46.0)
    return {"cols": cols, "cameras": cameras, "override": override_sockets is not None}


def main() -> None:
    args = common.parse_cli_args(sys.argv)
    out_dir = Path(args.get("out", ".")).resolve()
    artist_dir = Path(args.get("artist-dir", Path(__file__).parent / "artist")).resolve()
    lods_raw = args.get("lods", "0,1")
    lods = [int(x) for x in lods_raw.split(",") if x.strip()]
    render_azimuths = args.get("render-azimuths") == "1"
    exports: dict[str, object] = {}
    azimuths: list[str] = []

    for lod in lods:
        state = build_arch(lod, artist_dir)
        cols = state["cols"]
        glb_path = out_dir / f"washington-square-arch-lod{lod}.glb"
        stats = common.export_glb(glb_path, [cols["generated"], cols["artist"]])
        exports[f"lod{lod}"] = stats
        if render_azimuths and lod == 0:
            azimuths = common.render_azimuth_previews(out_dir / "azimuths", state["cameras"])

    common.write_build_report(
        out_dir / "build-report.json",
        {
            "id": "washington-square-arch",
            "anchor": [-73.9971025, 40.7312347],
            "yaw": 32.71,
            "height": ARCH_HEIGHT,
            "azimuths": azimuths,
            "exports": exports,
        },
    )


if __name__ == "__main__":
    main()
