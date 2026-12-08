# Mailwoman v12.4.0 Full-Planet Seven-Suite Cross-Geocoder Benchmark

Date: 2026-12-07
Archive: `docs/static/benchmarks/v12.4.0/`
Offline scorer: `node docs/static/benchmarks/v12.4.0/score-benchmarks.mjs`
Runbook: `docs/engineering/reference/pelias-aws-benchmark-host.mdx`

## Executive summary

This evaluation compares five full-planet geocoder configurations across seven suites (`3,484` total queries) using identical bare, hintless top-1 inputs (`countryScope: "none"`). Unlike the `v12.3.0` evaluation (where Pelias held 12 countries and 9 US states), every engine in `v12.4.0` covers 100% of the planet (`108/108` countries reached at `<= 25 km` on Suite 6) with zero partial-footprint exclusions.

- **Suite 1 (`open-truth-297`, `n=297`):** `mailwoman-12.4.0-plus-osm` reaches **`97.3%`** at `<= 1 km` (`91.6%` at `<= 100 m`, `100.0%` at `<= 25 km`, `0.0%` empty, median `1 m`), ahead of full-planet Pelias (`95.3%` at `<= 1 km`, `92.9%` at `<= 100 m`, `98.3%` at `<= 25 km`), `mailwoman-12.4.0-permissive` (`85.9%` at `<= 1 km`, `100.0%` at `<= 25 km`), Photon `1.3.0` (`85.9%` at `<= 1 km`), and OSMF Nominatim `5.3.0` (`82.2%` at `<= 1 km`).
- **Suite 2 (`perturbation-ablation`, `300` bases / `1,734` queries):** Under `plus_unknown_venue` at `<= 1 km`, `mailwoman-12.4.0-plus-osm` drops `0.3 pp` (`96.0%` -> `95.7%`) and `mailwoman-12.4.0-permissive` drops `0.3 pp` (`91.3%` -> `91.0%`), compared with `-6.3 pp` for full-planet Pelias (`89.3%` -> `83.0%`), `-82.0 pp` for Photon (`85.0%` -> `3.0%`), and `-84.0 pp` for Nominatim on the 100-base sample (`84.0%` -> `0.0%`). Under `drop_house_number`, `mailwoman-12.4.0-plus-osm` leads at `86.6%` (`<= 1 km`) vs `71.4%` for full-planet Pelias.
- **Suite 3 (`pelias-acceptance`, full `n=500`):** Photon leads at `80.4%` (`<= 1 km`), followed by `mailwoman-12.4.0-plus-osm` at **`66.0%`** and `mailwoman-12.4.0-permissive` at **`59.8%`**, both ahead of full-planet Pelias at `58.0%` on Pelias's own acceptance and geocoder-tester suite.
- **Suite 4 (`abstention-precision`, `n=90`):** Both Mailwoman modes abstain on **`67.8%`** (`61/90`) of non-address inputs vs `15.6%` (`14/90`) for Nominatim, `8.9%` (`8/90`) for full-planet Pelias, and `5.6%` (`5/90`) for Photon. (Post-`v12.4.0` work on `main` raised permissive abstention further to `88/90 = 97.8%`.)
- **Suite 5 (`multilingual-scripts`, full `n=314` across 10 scripts):** `mailwoman-12.4.0-plus-osm` reaches **`98.4%`** at `<= 25 km` (`0.0%` empty, p90 `7.06 km`) and `mailwoman-12.4.0-permissive` reaches `97.8%`, ahead of Nominatim (`91.7%`), full-planet Pelias (`81.5%`, `6.1%` empty, p90 `266.3 km`), and Photon (`60.5%`, p90 `8,011.6 km`). At `<= 1 km`, Nominatim leads at `46.5%` vs `34.4%` for `mailwoman-12.4.0-plus-osm`, `30.3%` for Photon, and `22.6%` for full-planet Pelias.
- **Suite 6 (`worldwide-coverage`, full `n=429`, `108` countries, `6` continents):** All five engines reach `108/108` countries at `<= 25 km`. `mailwoman-12.4.0-plus-osm` leads at `<= 25 km` (`97.9%`, `0.0%` empty) and `<= 5 km` (`87.6%`), ahead of Nominatim (`92.8%` / `85.5%`), Photon (`89.5%` / `80.2%`), and full-planet Pelias (`86.5%` / `74.8%`). At `<= 1 km`, Nominatim leads at `54.1%` vs Photon (`51.5%`), `mailwoman-12.4.0-plus-osm` (`50.8%`), `mailwoman-12.4.0-permissive` (`50.6%`), and full-planet Pelias (`38.5%`).
- **Suite 7 (`esoteric-spatial-inputs`, `n=100` coordinate rows + `n=20` spatial-query abstentions):** Both Mailwoman modes resolve **`100.0%`** (`100/100`) of Plus Codes, decimal coordinates, DMS coordinates, H3 cells, and prefixed geohashes within tolerance and abstain on **`100.0%`** (`20/20`) of spatial queries. Full-planet Pelias resolves `0.0%` (`0/100`) and abstains on `10.0%` (`2/20`), Photon resolves `0.0%` (`0/100`) and abstains on `15.0%` (`3/20`), and Nominatim resolves `29.0%` (`29/100`, decimal and DMS coordinates only) and abstains on `75.0%` (`15/20`).

## Operational footprint and latency

| Engine                        | Scope                          | Runtime footprint                                                 | Throughput   | Latency `p50`    | Latency `p95`    | Latency `p99`    |
| ----------------------------- | ------------------------------ | ----------------------------------------------------------------- | ------------ | ---------------- | ---------------- | ---------------- |
| `mailwoman-12.4.0-permissive` | Full planet (zero OSM)         | `631 MiB` peak RSS, single Node process                           | `42.4 qps`   | `11.8 ms`        | `53.6 ms`        | `322.1 ms`       |
| `mailwoman-12.4.0-plus-osm`   | Full planet (+OSM overlay)     | `588.9 MiB` peak RSS, single Node process                         | `38.5 qps`   | `14.4 ms`        | `60.5 ms`        | `322.6 ms`       |
| `pelias-planet`               | Full planet (`763.7M` ES docs) | `68.1 GiB` warm RAM, `437 GiB` disk, 6 containers (`r7i.8xlarge`) | `29.6 qps`   | `18.0 ms`        | `102.1 ms`       | `290.3 ms`       |
| `photon-1.3.0`                | Full planet (`2026-08-03`)     | Local Java + OpenSearch container                                 | `8.3 qps`    | `61.3 ms`        | `412.0 ms`       | `832.5 ms`       |
| `nominatim-osmf-planet`       | Full planet (`5.3.0`, remote)  | Public OSMF HTTPS service (`n=1,833`)                             | Rate-limited | `188.4 ms` (WAN) | `657.1 ms` (WAN) | `874.4 ms` (WAN) |

Note: `mailwoman-12.4.0-{permissive,plus-osm}` and `photon-1.3.0` ran locally on the lab host, `pelias-planet` ran over loopback (`http://127.0.0.1:4000`) on a dedicated AWS `r7i.8xlarge` (`Intel Xeon Platinum 8488C`, `32` vCPU, `256 GiB` RAM, `gp3` EBS), and `nominatim-osmf-planet` ran over HTTPS against `nominatim.openstreetmap.org` (latency includes WAN RTT).

## Suite-by-suite summary

### Suite 1: `open-truth-297` (`n=297`, 11 countries, 9 US states)

| Engine                        | `<= 100 m`  | `<= 1 km`   | `<= 5 km`   | `<= 25 km`   | Empty   | Median error | `p90` error |
| ----------------------------- | ----------- | ----------- | ----------- | ------------ | ------- | ------------ | ----------- |
| `mailwoman-12.4.0-plus-osm`   | `91.6%`     | **`97.3%`** | **`99.7%`** | **`100.0%`** | `0.0%`  | `1 m`        | `43 m`      |
| `pelias-planet`               | **`92.9%`** | `95.3%`     | `96.3%`     | `98.3%`      | `0.0%`  | `0 m`        | `15 m`      |
| `mailwoman-12.4.0-permissive` | `75.4%`     | `85.9%`     | `98.7%`     | **`100.0%`** | `0.0%`  | `2 m`        | `1.43 km`   |
| `photon-1.3.0`                | `71.4%`     | `85.9%`     | `91.9%`     | `92.9%`      | `6.7%`  | `5 m`        | `668 m`     |
| `nominatim-osmf-planet`       | `71.7%`     | `82.2%`     | `84.8%`     | `85.5%`      | `14.1%` | `4 m`        | `209 m`     |

Per-country `<= 1 km / <= 100 m` breakdown across all 11 countries:

| Country       | Code | `n` | `mw-permissive` | `mw-plus-osm`   | `pelias-planet` | `photon-1.3.0`  | `nominatim-osmf-planet` |
| ------------- | ---- | --- | --------------- | --------------- | --------------- | --------------- | ----------------------- |
| Australia     | `AU` | 56  | 98.2% / 91.1%   | 98.2% / 91.1%   | 94.6% / 92.9%   | 83.9% / 53.6%   | 91.1% / 57.1%           |
| Austria       | `AT` | 8   | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 87.5%  | 100.0% / 87.5%  | 100.0% / 87.5%          |
| Belgium       | `BE` | 7   | 85.7% / 85.7%   | 100.0% / 85.7%  | 85.7% / 57.1%   | 100.0% / 100.0% | 100.0% / 85.7%          |
| Czechia       | `CZ` | 8   | 100.0% / 100.0% | 100.0% / 100.0% | 87.5% / 75.0%   | 100.0% / 100.0% | 100.0% / 100.0%         |
| Denmark       | `DK` | 7   | 100.0% / 100.0% | 100.0% / 100.0% | 71.4% / 71.4%   | 100.0% / 100.0% | 85.7% / 85.7%           |
| France        | `FR` | 45  | 86.7% / 64.4%   | 86.7% / 64.4%   | 100.0% / 97.8%  | 55.6% / 37.8%   | 53.3% / 42.2%           |
| Germany       | `DE` | 49  | 30.6% / 0.0%    | 98.0% / 98.0%   | 89.8% / 89.8%   | 98.0% / 95.9%   | 73.5% / 73.5%           |
| Netherlands   | `NL` | 7   | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0%         |
| New Zealand   | `NZ` | 57  | 100.0% / 100.0% | 100.0% / 100.0% | 98.2% / 98.2%   | 100.0% / 100.0% | 100.0% / 100.0%         |
| Switzerland   | `CH` | 8   | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 87.5% / 75.0%   | 100.0% / 87.5%          |
| United States | `US` | 45  | 100.0% / 95.6%  | 100.0% / 95.6%  | 97.8% / 95.6%   | 75.6% / 42.2%   | 71.1% / 62.2%           |

### Suite 2: `perturbation-ablation` (`300` bases, `1,734` rows, paired `<= 1 km`)

| Perturbation            | `n` | `mw-permissive`     | `mw-plus-osm`           | `pelias-planet`      | `photon-1.3.0`       |
| ----------------------- | --- | ------------------- | ----------------------- | -------------------- | -------------------- |
| `canonical`             | 300 | `91.3%` (`+0.0 pp`) | **`96.0%`** (`+0.0 pp`) | `89.3%` (`+0.0 pp`)  | `85.0%` (`+0.0 pp`)  |
| `plus_unknown_venue`    | 300 | `91.0%` (`-0.3 pp`) | **`95.7%`** (`-0.3 pp`) | `83.0%` (`-6.3 pp`)  | `3.0%` (`-82.0 pp`)  |
| `plus_secondary_unit`   | 300 | `90.7%` (`-0.7 pp`) | **`95.3%`** (`-0.7 pp`) | `88.3%` (`-1.0 pp`)  | `43.0%` (`-42.0 pp`) |
| `no_commas_abbreviated` | 300 | `90.0%` (`-1.3 pp`) | **`94.7%`** (`-1.3 pp`) | `88.7%` (`-0.7 pp`)  | `81.3%` (`-3.7 pp`)  |
| `drop_postcode`         | 244 | `80.7%` (`-8.6 pp`) | **`91.0%`** (`-4.1 pp`) | `84.8%` (`-2.5 pp`)  | `81.1%` (`-0.4 pp`)  |
| `drop_house_number`     | 290 | `82.4%` (`-9.3 pp`) | **`86.6%`** (`-9.7 pp`) | `71.4%` (`-18.3 pp`) | `80.0%` (`-5.9 pp`)  |

On the paired 100-base sample (`583` rows) covering all five engines including `nominatim-osmf-planet`, Nominatim drops from `84.0%` (`canonical`) to `0.0%` on both `plus_unknown_venue` (`-84.0 pp`) and `plus_secondary_unit` (`-84.0 pp`), while `mailwoman-12.4.0-plus-osm` holds `95.0%` (`-1.0 pp`) on both.

Per-country `<= 1 km / <= 100 m` breakdown across all 12 Suite 2 countries (`1,734` paired queries):

| Country        | Code | `n` | `mw-permissive` | `mw-plus-osm`   | `pelias-planet` | `photon-1.3.0` |
| -------------- | ---- | --- | --------------- | --------------- | --------------- | -------------- |
| Australia      | `AU` | 70  | 92.9% / 75.7%   | 92.9% / 74.3%   | 81.4% / 67.1%   | 50.0% / 30.0%  |
| Austria        | `AT` | 18  | 94.4% / 88.9%   | 94.4% / 88.9%   | 94.4% / 55.6%   | 66.7% / 61.1%  |
| Belgium        | `BE` | 18  | 100.0% / 94.4%  | 100.0% / 94.4%  | 66.7% / 33.3%   | 83.3% / 72.2%  |
| Czechia        | `CZ` | 180 | 59.4% / 38.9%   | 67.8% / 38.9%   | 22.8% / 12.2%   | 71.1% / 62.2%  |
| Denmark        | `DK` | 24  | 91.7% / 83.3%   | 91.7% / 87.5%   | 66.7% / 58.3%   | 75.0% / 66.7%  |
| France         | `FR` | 354 | 90.7% / 75.7%   | 94.1% / 79.1%   | 97.7% / 91.0%   | 68.4% / 49.7%  |
| Germany        | `DE` | 71  | 22.5% / 0.0%    | 98.6% / 91.5%   | 88.7% / 77.5%   | 74.6% / 70.4%  |
| Netherlands    | `NL` | 24  | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 95.8%  | 75.0% / 75.0%  |
| New Zealand    | `NZ` | 286 | 96.2% / 85.0%   | 96.5% / 85.3%   | 91.6% / 81.5%   | 64.7% / 53.8%  |
| Switzerland    | `CH` | 23  | 100.0% / 82.6%  | 100.0% / 82.6%  | 95.7% / 78.3%   | 52.2% / 52.2%  |
| United Kingdom | `GB` | 66  | 84.8% / 68.2%   | 100.0% / 97.0%  | 90.9% / 86.4%   | 83.3% / 78.8%  |
| United States  | `US` | 600 | 96.8% / 85.2%   | 97.0% / 85.2%   | 90.3% / 82.7%   | 49.0% / 26.2%  |

### Suite 3: `pelias-acceptance` (full `n=500`, zero exclusions)

| Engine                        | `<= 100 m`  | `<= 1 km`   | `<= 5 km`   | `<= 25 km`  | Empty  | Median error |
| ----------------------------- | ----------- | ----------- | ----------- | ----------- | ------ | ------------ |
| `photon-1.3.0`                | **`57.0%`** | **`80.4%`** | **`88.4%`** | **`90.2%`** | `4.8%` | `53 m`       |
| `mailwoman-12.4.0-plus-osm`   | `39.2%`     | `66.0%`     | `81.8%`     | `88.6%`     | `5.8%` | `229 m`      |
| `mailwoman-12.4.0-permissive` | `35.2%`     | `59.8%`     | `77.6%`     | `84.8%`     | `9.6%` | `333 m`      |
| `pelias-planet`               | `31.6%`     | `58.0%`     | `71.6%`     | `80.4%`     | `0.6%` | `496 m`      |

### Suite 4: `abstention-precision` (`n=90`, higher abstention is better)

| Engine                        | Abstained             | Hallucinated |
| ----------------------------- | --------------------- | ------------ |
| `mailwoman-12.4.0-permissive` | **`67.8%`** (`61/90`) | `29/90`      |
| `mailwoman-12.4.0-plus-osm`   | **`67.8%`** (`61/90`) | `29/90`      |
| `nominatim-osmf-planet`       | `15.6%` (`14/90`)     | `76/90`      |
| `pelias-planet`               | `8.9%` (`8/90`)       | `82/90`      |
| `photon-1.3.0`                | `5.6%` (`5/90`)       | `85/90`      |

### Suite 5: `multilingual-scripts` (full `n=314`, 10 script categories)

| Engine                        | `<= 1 km`   | `<= 5 km`   | `<= 25 km`  | Empty      | Median error  | `p90` error   |
| ----------------------------- | ----------- | ----------- | ----------- | ---------- | ------------- | ------------- |
| `mailwoman-12.4.0-plus-osm`   | `34.4%`     | `81.8%`     | **`98.4%`** | **`0.0%`** | `1.85 km`     | **`7.06 km`** |
| `mailwoman-12.4.0-permissive` | `34.1%`     | `80.9%`     | `97.8%`     | `0.6%`     | `1.85 km`     | `7.35 km`     |
| `nominatim-osmf-planet`       | **`46.5%`** | **`83.1%`** | `91.7%`     | `1.9%`     | **`1.10 km`** | `9.00 km`     |
| `pelias-planet`               | `22.6%`     | `64.0%`     | `81.5%`     | `6.1%`     | `2.82 km`     | `266.31 km`   |
| `photon-1.3.0`                | `30.3%`     | `51.6%`     | `60.5%`     | `4.5%`     | `3.15 km`     | `8,011.60 km` |

### Suite 6: `worldwide-coverage` (full `n=429`, `108` countries, `6` continents)

| Engine                        | `<= 1 km`   | `<= 5 km`   | `<= 25 km`  | Countries (`<= 25 km`) | Empty      | Median error |
| ----------------------------- | ----------- | ----------- | ----------- | ---------------------- | ---------- | ------------ |
| `mailwoman-12.4.0-plus-osm`   | `50.8%`     | **`87.6%`** | **`97.9%`** | `108/108`              | **`0.0%`** | `920 m`      |
| `mailwoman-12.4.0-permissive` | `50.6%`     | `87.4%`     | `97.7%`     | `108/108`              | **`0.0%`** | `939 m`      |
| `nominatim-osmf-planet`       | **`54.1%`** | `85.5%`     | `92.8%`     | `108/108`              | `4.0%`     | **`789 m`**  |
| `photon-1.3.0`                | `51.5%`     | `80.2%`     | `89.5%`     | `108/108`              | `1.9%`     | `944 m`      |
| `pelias-planet`               | `38.5%`     | `74.8%`     | `86.5%`     | `108/108`              | `0.2%`     | `1.67 km`    |

At `<= 25 km`, `mailwoman-12.4.0-plus-osm` resolves `100%` of tested queries in `99/108` countries and `mailwoman-12.4.0-permissive` resolves `100%` in `98/108` countries, compared with `79/108` for `nominatim-osmf-planet`, `71/108` for `photon-1.3.0`, and `59/108` for `pelias-planet`. The complete 108-country table is published in `docs/static/benchmarks/v12.4.0/scores-summary.json` (`suite6_worldwide_by_country`) and rendered on `/evidence/comparisons#per-country-breakdowns`.

Per-continent `<= 25 km / <= 5 km` breakdown:

| Continent     | Countries | `n` | `mw-permissive` | `mw-plus-osm` | `pelias-planet` | `photon-1.3.0` | `nominatim-osmf-planet` |
| ------------- | --------- | --- | --------------- | ------------- | --------------- | -------------- | ----------------------- |
| Africa        | 22        | 88  | 97.7% / 86.4%   | 97.7% / 86.4% | 92.0% / 78.4%   | 90.9% / 84.1%  | 93.2% / 87.5%           |
| Asia          | 26        | 104 | 97.1% / 82.7%   | 98.1% / 83.7% | 80.8% / 63.5%   | 84.6% / 68.3%  | 90.4% / 78.8%           |
| Europe        | 26        | 104 | 99.0% / 92.3%   | 99.0% / 92.3% | 88.5% / 79.8%   | 96.2% / 91.3%  | 96.2% / 92.3%           |
| North America | 14        | 56  | 98.2% / 89.3%   | 98.2% / 89.3% | 91.1% / 83.9%   | 91.1% / 85.7%  | 89.3% / 83.9%           |
| South America | 12        | 48  | 97.9% / 91.7%   | 97.9% / 91.7% | 81.3% / 75.0%   | 83.3% / 72.9%  | 95.8% / 85.4%           |
| Oceania       | 8         | 29  | 93.1% / 79.3%   | 93.1% / 79.3% | 82.8% / 69.0%   | 86.2% / 72.4%  | 89.7% / 82.8%           |

### Suite 7: `esoteric-spatial-inputs` (`n=100` coordinate rows + `n=20` spatial-query abstentions)

| Stratum                     | `n` | `mw-permissive`      | `mw-plus-osm`        | `pelias-planet`   | `photon-1.3.0`    | `nominatim-osmf-planet` |
| --------------------------- | --- | -------------------- | -------------------- | ----------------- | ----------------- | ----------------------- |
| `plus_code_global`          | 20  | **`100%`**           | **`100%`**           | `0%` (`20` empty) | `0%` (`20` empty) | `0%` (`20` empty)       |
| `plus_code_local`           | 20  | **`100%`**           | **`100%`**           | `0%` (`5` wrong)  | `0%` (`12` wrong) | `0%` (`20` empty)       |
| `coordinates_decimal`       | 15  | **`100%`**           | **`100%`**           | `0%` (`2` wrong)  | `0%` (`9` wrong)  | `93%` (`1` wrong)       |
| `coordinates_dms`           | 15  | **`100%`**           | **`100%`**           | `0%` (`15` empty) | `0%` (`10` wrong) | **`100%`**              |
| `h3_cell`                   | 15  | **`100%`**           | **`100%`**           | `0%` (`15` empty) | `0%` (`15` empty) | `0%` (`15` empty)       |
| `geohash_prefixed`          | 15  | **`100%`**           | **`100%`**           | `0%` (`15` empty) | `0%` (`15` empty) | `0%` (`15` empty)       |
| `spatial_queries` (abstain) | 20  | **`100%`** (`20/20`) | **`100%`** (`20/20`) | `10%` (`2/20`)    | `15%` (`3/20`)    | `75%` (`15/20`)         |

## Full-planet Pelias AWS build verification

Full-planet Pelias ran on AWS `us-west-2c` (`i-0affb65001b371b5f`, `r7i.8xlarge`, persistent `1,000 GiB` `gp3` `vol-0087633574f76453b`), indexing `763,714,835` Elasticsearch documents (`whosonfirst` `8,290,648`, `geonames` `13,405,813`, `polylines` `31,435,609`, `openaddresses` `488,369,074`, `openstreetmap` `218,369,691` added / `253,649,300` total with polylines) plus `placeholder` (`5.6 GiB`) and `interpolation` (`street.db` `9.4 GiB` + `address.db` `26 GiB`, `99,053,143` street vertices). After benchmark download, `vol-0087633574f76453b` was verified downscaled to baseline `3,000` IOPS / `125` MB/s and `i-0affb65001b371b5f` was verified `stopped`.
