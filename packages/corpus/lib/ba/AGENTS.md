# AGENTS.md — corpus sources for Bosnia and Herzegovina

## How this repository treats Bosnia and Herzegovina address data

The Federation of Bosnia and Herzegovina (FBiH) Federal Administration for Geodetic and Real Property Affairs (FGU FBiH) _Adresni registar Federacije BiH_ (`IPP FBiH` ISO 19139 record `a1b99f36-6471-470f-a48b-bd5c2f2029c4` and `https://www.katastar.ba/koristenje`, archived at `internal/records/evidence/rights/ba-fgu-fbih-2026-12-11/`) is refused for corpus ingest and public layer distribution.

The publisher's metadata restricts public Geoportal access to viewing only (`Nema ograničenja javnom uvidu putem Geoportala FGU/IPP`) and subjects data access and use to written purpose-limited applications and municipal fee tariffs (`Ograničeno korištenje i pristup podacima u skladu sa važećim propisima i tarifama jedinica lokalne samouprave u Federaciji BiH`). The register also covers only the Federation entity (excluding Republika Srpska and Brčko District). That refusal is recorded in `packages/corpus/data/license-decisions.json` under `unchecked-access-restricted-ba-federal-administration-for-geodetic-and-real`.

`address-records/fbih-inspire.ts` parses INSPIRE Address GML, GeoJSON, and CSV extracts into `AddressRecord` objects solely as a `build-local` or `private` adapter for operators holding written FGU FBiH or municipal authorization. Do not build shipped layers or elect FBiH extracts for public corpus ingest unless the publisher adopts an open bulk license reviewed under `../../AGENTS.md`.
