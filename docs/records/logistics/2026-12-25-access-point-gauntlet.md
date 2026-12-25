# Commercial Logistics Access-Point Snapping Gauntlet (2026-12-25)

This record documents the baseline versus hint-assisted snapping diagnostic for Issue #4165, run via `packages/mailwoman/tools/dev-tools/logistics/access/gauntlet.run.ts` over 51 public-domain US commercial freight facilities across 10 states.

## Inputs and methodology

- **Ground-truth gauntlet (`packages/mailwoman/tools/dev-tools/logistics/access/gauntlet.fixture.jsonl`):** 96 US rail TOFC/COFC ramps and marine Ro/Ro port terminals from USDOT BTS NTAD (`LicenseRef-USGov-Public-Domain`, zero OpenStreetMap ODbL data) that record both a mailing street (`TERM_ADDRESS`) and a separate truck access road (`ACCESS_RD`).
- **Evaluated subset (`N = 51`):** All gauntlet facilities in DE (2), FL (8), GA (4), HI (3), IL (8), MS (3), NJ (5), OR (1), VA (4), and WA (13), evaluated against live Geofabrik state PBFs held locally under `$MAILWOMAN_DATA_ROOT/cache/logistics-audit/`.
- **Arms compared (`250 m` snap radius):**
  - **Baseline:** Bare `(latitude, longitude)` snapping to the nearest drivable highway way without street hints or bridge, tunnel, and ramp filters.
  - **Hint-assisted:** `deriveRoutableAccessHint` serialized through `toValhallaLocation` (`street`, `search_filter` excluding bridges, tunnels, and ramps, plus service-road de-prioritization).

## Results (`N = 51`)

Hint-assisted snapping improved **14** facilities from failure to `ok` with **0** regressions (`15.7%` to `43.1%` exact access-road match, +27.4 percentage points) and eliminated both limited-access overpass locks.

| Verdict                           | Baseline (bare coordinate) | Hint-assisted (`RoutableAccessHint`) |
| :-------------------------------- | -------------------------: | -----------------------------------: |
| `ok`                              |                  8 (15.7%) |                           22 (43.1%) |
| `wrong_street_or_alley`           |                 38 (74.5%) |                           23 (45.1%) |
| `overpass_or_limited_access_lock` |                   2 (3.9%) |                             0 (0.0%) |
| `passenger_vs_truck_entrance`     |                   3 (5.9%) |                            6 (11.8%) |
| `wrong_carriageway`               |                   0 (0.0%) |                             0 (0.0%) |
| `unmatched`                       |                   0 (0.0%) |                             0 (0.0%) |

## Representative fixed facilities

| Facility                                   | Postal address            | Truck access road              | Baseline failure                                                       | Hint-assisted result                          |
| :----------------------------------------- | :------------------------ | :----------------------------- | :--------------------------------------------------------------------- | :-------------------------------------------- |
| Port of Miami POMTOC (Miami, FL)           | `635 Australia Way`       | `Port Blvd.`                   | `wrong_street_or_alley` (unnamed service road, `5.7 m`)                | `ok` (`Port Boulevard`, `20.4 m`)             |
| Port of Olympia Seaport (Olympia, WA)      | `911 Washington St NE`    | `Franklin St NE`               | `passenger_vs_truck_entrance` (`Washington Street Northeast`, `3.2 m`) | `ok` (`Franklin Street Northeast`, `105.5 m`) |
| Port of Tacoma Terminal 7 (Tacoma, WA)     | `2209 E. 11th Street`     | `Sitcum Way`                   | `wrong_street_or_alley` (unnamed service road, `4.6 m`)                | `ok` (`East Sitcum Way`, `64.5 m`)            |
| Port of Seattle Terminal 115 (Seattle, WA) | `6700 W Marginal Way SW`  | `SW Front St`                  | `wrong_street_or_alley` (unnamed service road, `24.5 m`)               | `ok` (`Southwest Front Street`, `85.6 m`)     |
| Chatham ICTF (Savannah, GA)                | `2 Main Street`           | `Brampton Rd., Tomochichi Rd.` | `wrong_street_or_alley` (`Rappe Way`, `3 m`)                           | `ok` (`Tomochichi Road`, `117 m`)             |
| Kearny Intermodal (Kearny, NJ)             | `700 Old Fish House Road` | `Pennsylvania Ave.`            | `wrong_street_or_alley` (unnamed service road, `3.6 m`)                | `ok` (`Pennsylvania Avenue`, `144.9 m`)       |
| Northlake Global II (Northlake, IL)        | `301 W. Lake Street`      | `47th Avenue`                  | `wrong_street_or_alley` (unnamed service road, `0.6 m`)                | `ok` (`47th Avenue`, `158.7 m`)               |

## Residual failure mechanisms

Three concrete mechanisms account for the remaining 29 non-`ok` facilities in the hint-assisted arm:

1. **Street-name normalization gaps in the diagnostic scorer:** Palm Beach Terminal (`MLK Jr Blvd` versus `Dr Martin Luther King Jr Boulevard` at `0 m`) and Port of Savannah Ocean Terminal (`River Street` versus `West River Street` at `0.8 m`, where `river` was excluded by bridge-crossing stopwords) snapped to the right road.
2. **Truck entrance coordinates far from facility centroids:** Large port and rail complexes (for example Wilmington Marine Terminal at `1 Hausel Road` / `Old Ferry Road` and Port of Portland Terminal 6) place the truck entrance more than `250 m` from the published facility centroid, showing why distinct `access` and `entrance` point coordinates are needed in addition to a street-name string.
3. **Unmapped private yard roads and legacy BTS road names:** Several sites sit inside unnamed industrial yard networks where the nearest drivable way has no street name in OSM.
