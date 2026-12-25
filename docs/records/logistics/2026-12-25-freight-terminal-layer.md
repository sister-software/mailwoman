# Freight Terminal Layer Build Record

Date: 2026-12-25  
Artifact: `/mnt/mw/cache/logistics-audit/terminals.db` (`17 MiB`, read-only SQLite)  
Layer license: `CC0-1.0 AND LicenseRef-OurAirports-Public-Domain AND LicenseRef-USGov-Public-Domain`  
Related issue: `#4166`

## Summary

This build joins four non-ODbL public datasets into one sealed SQLite layer (`terminals.db`) backed by `@mailwoman/core/layers` manifest and H3 coverage metadata.
The layer keeps `@mailwoman/annotations` unchanged and provides sub-millisecond `TerminalLookup.byCode` and `TerminalLookup.nearestByMode` queries over global ports, rail intermodal ramps, airports, and trade locations.

Direct UNECE `unlocode.unece.org` CSV downloads (`ch-transport-1`) remain excluded.
Commercial seaport UN/LOCODE mappings come from Column 6 of NGA World Port Index (Pub. 150), with CC0-1.0 Wikidata `P1937` filling global inland and secondary trade codes that NGA WPI doesn't list.

## Source Composition

| Source                           | License                                | Rows ingested | Notes                                                         |
| -------------------------------- | -------------------------------------- | ------------: | ------------------------------------------------------------- |
| NGA World Port Index (Pub. 150)  | `LicenseRef-USGov-Public-Domain`       |         3,809 | 3,345 rows with valid Column 6 UN/LOCODE                      |
| Wikidata `P1937` SPARQL CSV      | `CC0-1.0`                              |        41,580 | 2,073 overlapping UN/LOCODEs deferred to NGA WPI              |
| OurAirports (`airports.csv`)     | `LicenseRef-OurAirports-Public-Domain` |        11,324 | Open large, medium, and small airports with IATA or ICAO      |
| BTS NTAD Rail TOFC/COFC          | `LicenseRef-USGov-Public-Domain`       |           241 | US intermodal rail ramps with `ACCESS_RD` and `TERM_ADDRESS`  |
| BTS NTAD Marine Roll-on/Roll-off | `LicenseRef-USGov-Public-Domain`       |            84 | US marine Ro/Ro terminals                                     |
| BTS NTAD Air-to-Truck            | `LicenseRef-USGov-Public-Domain`       |           404 | Top 60 US airports (`basis: "source_present"`)                |
| **Total**                        |                                        |    **57,442** | **68,970 indexed code mappings across 16,251 H3 res-4 cells** |

## Attribution and Compatibility

The sealed `layer_manifest` row embeds the required NGA 10 U.S.C. § 425 disclaimer verbatim beside BTS NTAD, Wikidata `P1937`, and OurAirports attributions.

`UNLocodeLookup` in `@mailwoman/un-locode-lookup` inspects `PRAGMA table_info(un_locode)` on open and exposes `hasColumn(name)` so pre-existing `un-locode.db` files remain readable without schema migration.

`@mailwoman/poi-taxonomy` adds `rail_intermodal_terminal` and `freight_terminal` beside `seaport` in `data/curated-overlay.json` and regenerates `data/taxonomy.json` (`2,118` categories, `76` synonyms).

## Verification and Query Latency

Measured locally against `/mnt/mw/cache/logistics-audit/terminals.db` (`500` `byCode` calls and `200` `nearestByMode` calls):

| Query                          | Sample size | p50 (ms) | p95 (ms) | Target   |
| ------------------------------ | ----------: | -------: | -------: | -------- |
| `TerminalLookup.byCode`        |         500 |    0.013 |    0.120 | `< 5 ms` |
| `TerminalLookup.nearestByMode` |         200 |    0.072 |    0.226 | `< 5 ms` |

Sample code resolutions observed on the built artifact:

| Input code | Matches | Primary match                                    | Source                 |
| ---------- | ------: | ------------------------------------------------ | ---------------------- |
| `US NYC`   |       1 | New York City (`port`)                           | `nga-world-port-index` |
| `NL RTM`   |       1 | Rotterdam (`port`)                               | `nga-world-port-index` |
| `DE HAM`   |       1 | Hamburg (`port`)                                 | `nga-world-port-index` |
| `US LGB`   |       1 | Long Beach (`port`)                              | `nga-world-port-index` |
| `SG SIN`   |       1 | SG SIN (`intermodal`)                            | `wikidata-p1937`       |
| `CN SHA`   |       1 | CN SHA (`intermodal`)                            | `wikidata-p1937`       |
| `LAX`      |      29 | Los Angeles International Airport (`airport`)    | `ourairports`          |
| `ORD`      |      15 | Chicago O'Hare International Airport (`airport`) | `ourairports`          |
| `FRA`      |       1 | Frankfurt Main Airport (`airport`)               | `ourairports`          |
