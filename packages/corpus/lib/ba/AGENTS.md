# AGENTS.md — corpus sources for Bosnia and Herzegovina

## How this repository treats Bosnia and Herzegovina address data

No license election has been recorded for Bosnia and Herzegovina (`BA`) or for the Federation of Bosnia and Herzegovina (FBiH) Federal Administration for Geodetic and Real Property Affairs (FGU) INSPIRE Address extracts.

`address-records/fbih-inspire.ts` parses INSPIRE Address GML, GeoJSON, and CSV extracts into `AddressRecord` objects for local inspection and future ingestion. Do not add `BA` rows to `packages/corpus/data/license-decisions.json` or build shipped layers from FBiH extracts until the publisher's open-extract terms are archived and reviewed under `../../AGENTS.md`.
