# AGENTS.md — corpus sources for Ethiopia

## How this repository treats Ethiopia address data

No license election has been recorded for Ethiopia (`ET`) or for any national or municipal ISO 19160-1 or K-Address register in Ethiopia. This repository has adopted no factual-data reading for Ethiopia. Rows are elected only on the publisher's own grant reviewed under `../../AGENTS.md` ("License election"). Do not add `ET` rows to `packages/corpus/data/license-decisions.json` or build `shipped` layers from unverified national registers until primary Ethiopian publisher terms are archived and reviewed.

The existing `et-business-register-1` entry in `packages/corpus/data/address-source-register.json` (Commercial Registration and Licensing register) remains `unchecked` until address fields, bulk access, and reuse terms are inspected.

## Separation from South Korea's domestic export restriction

Ethiopia holds a K-Address cooperation agreement with South Korea's Ministry of the Interior and Safety (MOIS). South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`, tracked under `LicenseRef-KR-Juso-Coordinates-Domestic-Only` and `LicenseObligation.DataResidency` in `../kr/AGENTS.md`) governs South Korean domestic spatial products only. That domestic export restriction doesn't attach to Ethiopian address registers. Ethiopia's national copyright, public-sector data, and hosting rules govern Ethiopian registers independently.

## Sovereign `build-local` ingestion and addressing regimes

In-country operators and Ethiopian agencies may parse local ISO 19160-1 and K-Address CSV or GeoJSON extracts through `packages/corpus/lib/k-address/` at layer tier `build-local` or `private` without bundling non-open coordinates into `shipped` artifacts and with zero dependency on South Korean Juso files.

Ethiopia operates a dual addressing regime documented in the UPU Postal Addressing Systems description (`ethEn.pdf`, `2002-7`, sha256 `5a5dd83db210dcabf886b717eae40420d0d92b40e9bde9f2f29e2f682e9b8fc3`): legacy sub-city (`kifle ketema`), woreda, kebele, and house-number addressing (`K. 3 W.47 house no 268`, `1000 ADDIS ABABA`, in Ge'ez `Ethi` and Latin `Latn` scripts) alongside ISO 19160-1 road-name and building-number addressing. Ethiopia uses four-digit postcodes printed before the locality.

The shared rules for reading a publisher's terms sit in `packages/corpus/AGENTS.md` under "License election". This file states only the country's legal position on address data.
