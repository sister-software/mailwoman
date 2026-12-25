# Multimodal SFD and Scope 3 Validation Record

Date: 2026-12-25  
Terminal database: `/mnt/mw/cache/logistics-audit/terminals.db` (`57,442` terminals)  
Fixture: `packages/mailwoman/tools/dev-tools/logistics/sfd/lanes.fixture.json` (`12` intermodal lanes)  
Related issue: `#4167`

## Summary

This record validates the composable multimodal Shortest Feasible Distance (SFD) and ISO 14083 Scope 3 calculator across `12` realistic international and domestic freight lanes using the sealed Freight Terminal Layer (`terminals.db`).

Each lane resolves canonical UN/LOCODE and IATA terminal coordinates, applies ISO 14083 distance uplifts (`+95 km` on air great-circle distance, `1.05` on planned road legs, `1.0` on primary odometer road legs, and `1.0` on sea container legs), computes Well-to-Tank (`WTT`), Tank-to-Wheel (`TTW`), and Well-to-Wheel (`WTW = WTT + TTW`) emissions, and records explicit per-leg license and ODbL provenance flags.

Default fixtures use open-government factor tables (`UK_DESNZ_2024_FACTORS` under `OGL-UK-3.0` and `US_EPA_2024_FACTORS` under `LicenseRef-USGov-Public-Domain`).
No proprietary GLEC v3.2 factor values are embedded in this repository.
Callers with a GLEC license can supply an external JSON factor table through `--factors <path>` or `loadEmissionFactorTable`.

## Measured 12-Lane Results (`uk-desnz-2024`, `OGL-UK-3.0`)

Offline road legs in this validation run used `EstimatedRoadCircuityProvider` (stamped `estimated_road_circuity_no_valhalla` in JSON output) because no local Valhalla HTTP server was running on this host.
`ValhallaRoadProvider` constructs truck-costing `/route` payloads from Issue 2 `RoutableAccessHint` projections and stamps `ODbL-1.0` whenever an OSM road graph is queried.

| Lane                        | Cargo (t) | Legs | Total SFD (km) | WTT (kgCO2e) | TTW (kgCO2e) |  WTW (kgCO2e) | ODbL |
| --------------------------- | --------: | ---: | -------------: | -----------: | -----------: | ------------: | ---- |
| `tpac-sha-lgb-ie`           |        18 |    2 |       10,911.8 |       533.58 |     2,648.66 |      3,182.25 | no   |
| `tpac-pus-sea-pdx`          |        20 |    2 |        9,613.1 |       705.83 |     3,477.21 |      4,183.03 | no   |
| `tatl-rtm-nyc-ewr`          |        15 |    2 |        6,346.9 |       312.02 |     1,579.16 |      1,891.18 | no   |
| `asia-eu-sin-ham`           |        22 |    2 |       15,608.3 |       881.02 |     4,417.52 |      5,298.53 | no   |
| `asia-usec-ngb-ga`          |        19 |    2 |       18,734.0 |     1,267.86 |     6,288.06 |      7,555.92 | no   |
| `us-truck-sea-lax-planned`  |        16 |    1 |        2,020.0 |       634.11 |     2,566.84 |      3,200.95 | no   |
| `us-truck-sea-lax-odometer` |        16 |    1 |        1,852.0 |       581.38 |     2,353.37 |      2,934.75 | no   |
| `us-truck-chi-nyc`          |        14 |    1 |        1,461.9 |       401.56 |     1,625.48 |      2,027.04 | no   |
| `air-hkg-lax-dray`          |       2.5 |    2 |       11,776.4 |     3,895.96 |    17,693.85 |     21,589.81 | no   |
| `air-fra-ord-dray`          |         3 |    2 |        7,073.6 |     2,808.77 |    12,756.46 |     15,565.23 | no   |
| `air-nrt-sea-dray`          |       1.8 |    2 |        7,762.5 |     1,848.88 |     8,396.83 |     10,245.72 | no   |
| `air-lhr-fra-short`         |       1.2 |    1 |          749.0 |       222.31 |     1,009.72 |      1,232.03 | no   |
| **Total (12 lanes)**        |           |      |                |              |              | **78,906.45** |      |

## Factor Table Comparison (`uk-desnz-2024` vs. `us-epa-2024`)

The same 12 lanes evaluated under `us-epa-2024` (`LicenseRef-USGov-Public-Domain`) produce `141,922.30 kgCO2e` total WTW compared to `78,906.45 kgCO2e` under `uk-desnz-2024`.
The gap stems from US EPA Table 8 publishing one aggregate Waterborne Craft factor (`66.94 gCO2e / tonne-km` WTW) rather than disaggregating deep-sea container vessels (`14.52` to `19.28 gCO2e / tonne-km` in UK DESNZ), and one aggregate Aircraft factor rather than separating short-haul from long-haul flights.
Each leg report stamps `factorTableID`, `factorTableVersion`, and `factorTableLicense` so those methodological differences remain auditable.

## Verification

- `yarn oxlint packages/mailwoman/tools/dev-tools/logistics/sfd/*.ts`: exit 0 (0 errors, 0 warnings).
- `yarn lint:prose:code packages/mailwoman/tools/dev-tools/logistics/sfd/*.ts`: exit 0 (0 errors, 0 warnings).
- `yarn compile`: exit 0.
- `yarn vitest run packages/mailwoman/tools/dev-tools/logistics/sfd/calculator.test.ts`: exit 0 (5/5 tests passed).
